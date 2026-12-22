import { deriveBondId } from './bondId';
import { exemptionReason } from './exempt';
import { ALL_BOND_LABELS, STATUS_LABEL, isBondLabel } from './labels';
import { parseMarker } from './marker';
import { DEFAULT_GRACE_HOURS } from './config';
import { readClosedFlag, renderComment, type RenderContext } from './render';
import type {
  Action,
  CloseReason,
  Decision,
  DecideInput,
  RequiredReason,
  Status,
  Verdict,
} from './types';

/** Effective grace period in hours: explicit override, else the config file, else the default. */
export function effectiveGraceHours(input: DecideInput): number {
  const o = input.graceHoursOverride;
  if (o !== undefined && Number.isFinite(o) && o > 0) return o;
  if (input.config.kind === 'ok') return input.config.config.graceHours;
  return DEFAULT_GRACE_HOURS;
}

/** Does `decide` need a bond lookup for this input? Used by the I/O layer to skip RPC calls. */
export function nonceForLookup(input: Pick<DecideInput, 'config' | 'submission'>): string | null {
  if (input.config.kind !== 'ok') return null;
  const m = parseMarker(input.submission.body);
  return m.kind === 'found' ? m.nonce : null;
}

function noop(verdict: Verdict): Decision {
  return { verdict, actions: [] };
}

function labelActions(current: string[], desired: string | null): Action[] {
  const actions: Action[] = [];
  const lowerDesired = desired?.toLowerCase() ?? null;
  for (const l of current) {
    if (isBondLabel(l) && l.toLowerCase() !== lowerDesired) actions.push({ type: 'remove_label', label: l });
  }
  if (desired && !current.some((l) => l.toLowerCase() === lowerDesired)) {
    actions.push({ type: 'add_label', label: desired });
  }
  return actions;
}

/**
 * The whole policy, as a pure function. All chain and GitHub facts arrive in `input`;
 * the result lists the exact changes still needed (so re-running on the post-state yields no actions).
 */
export function decide(input: DecideInput): Decision {
  const { submission, existingComment, now } = input;

  // ---- 1. config ----------------------------------------------------------------------------
  if (input.config.kind === 'missing') {
    return noop({
      status: 'unconfigured',
      notes: ['No submission-bond config file on the default branch; this repository is not protected. Nothing was changed.'],
    });
  }
  if (input.config.kind === 'invalid') {
    return noop({
      status: 'config_invalid',
      notes: input.config.errors.map((e) => `config: ${e}`),
    });
  }
  const config = input.config.config;
  if (config.repo.toLowerCase() !== input.repo.toLowerCase()) {
    return noop({
      status: 'config_invalid',
      reason: 'repo_mismatch',
      notes: [`config "repo" is ${config.repo} but this repository is ${input.repo}. Nothing was changed.`],
    });
  }

  // ---- 2. chain: repo registration ---------------------------------------------------------
  const repoLookup = input.repoLookup;
  if (!repoLookup || repoLookup.kind === 'error') {
    return noop({
      status: 'rpc_error',
      notes: [
        `Could not read get_repo from the chain (${repoLookup?.kind === 'error' ? repoLookup.message : 'no result'}). Failing safe: no label, comment or close was applied.`,
      ],
    });
  }

  const baseCtx = {
    submission,
    config,
    closed: existingComment ? readClosedFlag(existingComment.body) : null,
    showClosed: submission.state === 'closed',
    now,
  };

  const upsert = (ctx: RenderContext, onlyIfExists: boolean): Action[] => {
    const body = renderComment(ctx);
    if (body === null) return [];
    if (existingComment) {
      return existingComment.body === body ? [] : [{ type: 'update_comment', id: existingComment.id, body }];
    }
    return onlyIfExists ? [] : [{ type: 'create_comment', body }];
  };

  if (repoLookup.kind === 'not_found') {
    const verdict: Verdict = {
      status: 'unprotected',
      reason: 'repo_not_registered',
      notes: [`${config.repo} is not registered on the contract for maintainer ${config.maintainer}; not protected. Nothing was changed.`],
    };
    const ctx: RenderContext = { ...baseCtx, status: 'unprotected', reason: verdict.reason };
    return { verdict, actions: input.commentWhenUnprotected ? upsert(ctx, false) : [] };
  }
  const repoInfo = repoLookup.value;
  if (repoInfo.token !== config.token) {
    const verdict: Verdict = {
      status: 'unprotected',
      reason: 'token_mismatch',
      notes: [
        `On-chain token for ${config.repo} (${repoInfo.token}) differs from the config file (${config.token}); not protected. Nothing was changed.`,
      ],
    };
    const ctx: RenderContext = { ...baseCtx, status: 'unprotected', reason: verdict.reason };
    return { verdict, actions: input.commentWhenUnprotected ? upsert(ctx, false) : [] };
  }

  // ---- 3. exemption ---------------------------------------------------------------------------
  const exempt = exemptionReason(config, submission.author);
  if (exempt) {
    const verdict: Verdict = {
      status: 'exempt',
      reason: exempt,
      notes: [`${submission.author.login} is exempt (${exempt}); no bond required.`],
    };
    const ctx: RenderContext = { ...baseCtx, status: 'exempt', reason: exempt, repoInfo };
    // Clear stale bond labels; refresh our comment only if one already exists.
    return { verdict, actions: [...labelActions(submission.labels, null), ...upsert(ctx, true)] };
  }

  // ---- 4. marker ---------------------------------------------------------------------------------
  const marker = parseMarker(submission.body);
  const graceHours = effectiveGraceHours(input);
  const graceDeadline = new Date(new Date(submission.createdAt).getTime() + graceHours * 3_600_000);
  const graceExpired = now.getTime() >= graceDeadline.getTime();

  const required = (
    reason: RequiredReason,
    extra: Partial<RenderContext> & { bondId?: string; nonce?: string },
    note: string,
  ): Decision => {
    const closeNow: CloseReason | null =
      submission.state === 'open' && !baseCtx.closed && graceExpired ? 'grace_expired' : null;
    const ctx: RenderContext = {
      ...baseCtx,
      status: 'required',
      reason,
      repoInfo,
      graceDeadline,
      ...extra,
      closed: baseCtx.closed ?? closeNow,
      showClosed: baseCtx.showClosed || closeNow !== null,
    };
    const actions: Action[] = [...labelActions(submission.labels, STATUS_LABEL.required!)];
    if (closeNow) actions.push({ type: 'close', reason: closeNow });
    actions.push(...upsert(ctx, false));
    const verdict: Verdict = { status: 'required', reason, notes: [note] };
    if (extra.bondId) verdict.bondId = extra.bondId;
    if (extra.nonce) verdict.nonce = extra.nonce;
    return { verdict, actions };
  };

  if (marker.kind === 'none') {
    return required('missing_marker', {}, 'No Bond-Nonce line in the description.');
  }
  if (marker.kind === 'malformed') {
    return required('malformed_marker', { malformedRaw: marker.raw }, `Malformed Bond-Nonce line: "${marker.raw}".`);
  }

  // ---- 5. bond -------------------------------------------------------------------------------------
  const nonce = marker.nonce;
  const bondId = deriveBondId(config.repo, submission.author.login, nonce);
  const bondLookup = input.bondLookup;
  if (!bondLookup || bondLookup.kind === 'error') {
    return noop({
      status: 'rpc_error',
      bondId,
      nonce,
      notes: [
        `Could not read get_bond from the chain (${bondLookup?.kind === 'error' ? bondLookup.message : 'no result'}). Failing safe: no label, comment or close was applied.`,
      ],
    });
  }
  if (bondLookup.kind === 'not_found') {
    return required('bond_not_found', { bondId, nonce }, `No bond ${bondId} on chain.`);
  }
  const bond = bondLookup.value;
  if (bond.repo.toLowerCase() !== config.repo.toLowerCase()) {
    return required('wrong_repo', { bondId, nonce, bond }, `Bond ${bondId} is for ${bond.repo}, not ${config.repo}.`);
  }
  if (bond.maintainer !== config.maintainer) {
    return required('wrong_maintainer', { bondId, nonce, bond }, `Bond ${bondId} has a different maintainer.`);
  }
  // SPEC 6.4. Applied while the bond is Open. A settled bond (accepted/slashed/timed out) already
  // met the minimum when posted; raising min_amount later must not retroactively invalidate it.
  if (bond.status === 'Open' && bond.amount < repoInfo.minAmount) {
    return required(
      'amount_too_low',
      { bondId, nonce, bond },
      `Bond ${bondId} holds ${bond.amount} < min ${repoInfo.minAmount}.`,
    );
  }
  const earlier = (input.earlierWithSameNonce ?? []).filter((n) => n < submission.number);
  if (earlier.length > 0) {
    return required(
      'nonce_reused',
      { bondId, nonce, bond, earlier },
      `Nonce already used by ${earlier.map((n) => `#${n}`).join(', ')}.`,
    );
  }

  // ---- 6. valid bond: status mapping -----------------------------------------------------------
  const status: Status =
    bond.status === 'Open'
      ? 'posted'
      : bond.status === 'Accepted'
        ? 'accepted'
        : bond.status === 'Slashed'
          ? 'slashed'
          : 'expired';
  const closeNow: CloseReason | null =
    status === 'slashed' && submission.state === 'open' && !baseCtx.closed ? 'slashed' : null;
  const ctx: RenderContext = {
    ...baseCtx,
    status,
    repoInfo,
    bond,
    bondId,
    nonce,
    closed: baseCtx.closed ?? closeNow,
    showClosed: baseCtx.showClosed || closeNow !== null,
  };
  const actions: Action[] = [...labelActions(submission.labels, STATUS_LABEL[status]!)];
  if (closeNow) actions.push({ type: 'close', reason: closeNow });
  actions.push(...upsert(ctx, false));
  const notes = [`Bond ${bondId} is ${bond.status}.`];
  if (input.earlierWithSameNonce === null) notes.push('Nonce reuse search was unavailable; reuse was not checked.');
  return { verdict: { status, bondId, nonce, notes }, actions };
}

export { ALL_BOND_LABELS };
