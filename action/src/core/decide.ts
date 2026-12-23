import { depositFor } from './amount';
import { deriveBondId } from './bondId';
import { DEFAULT_GRACE_HOURS } from './config';
import { exemptionReason } from './exempt';
import { STATUS_LABEL, isBondLabel } from './labels';
import { parseMarker } from './marker';
import { renderComment, type RenderContext } from './render';
import { readState } from './state';
import type {
  Action,
  BondInfo,
  BondStatus,
  CloseReason,
  Decision,
  DecideInput,
  RepoConfigFile,
  RepoInfo,
  RequiredReason,
  Status,
  Submission,
  UnprotectedReason,
  Verdict,
} from './types';

const BOND_STATUS: Record<BondStatus, Status> = { Open: 'posted', Accepted: 'accepted', Slashed: 'slashed', TimedOut: 'expired' };

/** Effective grace period in hours: explicit override, else the config file, else the default. */
export function effectiveGraceHours(input: DecideInput): number {
  const o = input.graceHoursOverride;
  if (o !== undefined && Number.isFinite(o) && o > 0) return o;
  if (input.config.kind === 'ok') return input.config.config.graceHours;
  return DEFAULT_GRACE_HOURS;
}

/** The bond id the description points to, if it has a valid marker. */
export function bondIdFromBody(config: RepoConfigFile, submission: Submission): string | null {
  const m = parseMarker(submission.body);
  return m.kind === 'found' ? deriveBondId(config.repo, submission.author.login, m.nonce) : null;
}

/** Was this bond posted for this repository, to the maintainer it uses now? */
export function bondFits(config: RepoConfigFile, bond: BondInfo): boolean {
  return bond.repo.toLowerCase() === config.repo.toLowerCase() && bond.maintainer === config.maintainer;
}

/** Are the on-chain rules the ones the config file promises? */
export function rulesMatch(config: RepoConfigFile, repo: RepoInfo): boolean {
  return repo.token === config.token;
}

/**
 * A deposit posted long before its submission would run out before a maintainer could call the submission spam. So at least
 * half of the decision time must be left when the deposit is first seen here.
 */
export function leavesTimeToDecide(bond: BondInfo, now: Date): boolean {
  return (Number(bond.deadline) - now.getTime() / 1000) * 2 >= Number(bond.deadline - bond.createdAt);
}

function noop(verdict: Verdict): Decision {
  return { verdict, actions: [] };
}

function labelActions(current: string[], desired: string | null): Action[] {
  const actions: Action[] = [];
  for (const l of current) {
    if (isBondLabel(l) && l.toLowerCase() !== desired) actions.push({ type: 'remove_label', label: l });
  }
  if (desired && !current.some((l) => l.toLowerCase() === desired)) actions.push({ type: 'add_label', label: desired });
  return actions;
}

/**
 * The whole policy, as a pure function. All chain and GitHub facts arrive in `input`;
 * the result lists the exact changes still needed (so re-running on the post-state yields no actions).
 */
export function decide(input: DecideInput): Decision {
  const { submission, existingComment, now, repoLookup } = input;

  // ---- 1. config ----------------------------------------------------------------------------
  if (input.config.kind === 'missing') {
    return noop({ status: 'unconfigured', notes: ['No arrabon config file on the default branch; this repository is not protected. Nothing was changed.'] });
  }
  if (input.config.kind === 'invalid') {
    return noop({ status: 'config_invalid', notes: input.config.errors.map((e) => `config: ${e}`) });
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
  if (!repoLookup || repoLookup.kind === 'error') {
    return noop({
      status: 'rpc_error',
      notes: [`Could not read get_repo from the chain (${repoLookup?.kind === 'error' ? repoLookup.message : 'no result'}). Nothing was changed.`],
    });
  }

  const previous = readState(existingComment?.body);
  const base = { submission, config, state: previous, isClosed: submission.state === 'closed', now };
  const upsert = (ctx: RenderContext, onlyIfExists = false): Action[] => {
    const body = renderComment(ctx);
    if (body === null) return [];
    if (existingComment) return existingComment.body === body ? [] : [{ type: 'update_comment', id: existingComment.id, body }];
    return onlyIfExists ? [] : [{ type: 'create_comment', body }];
  };

  if (repoLookup.kind === 'not_found' || !rulesMatch(config, repoLookup.value)) {
    const [reason, note]: [UnprotectedReason, string] =
      repoLookup.kind === 'not_found'
        ? ['repo_not_registered', `${config.repo} is not registered on the contract for maintainer ${config.maintainer}`]
        : ['token_mismatch', `On-chain token for ${config.repo} (${repoLookup.value.token}) differs from the config file (${config.token})`];
    return {
      verdict: { status: 'unprotected', reason, notes: [`${note}; not protected. Nothing was changed.`] },
      actions: input.commentWhenUnprotected ? upsert({ ...base, status: 'unprotected', reason }) : [],
    };
  }
  const repoInfo = repoLookup.value;

  const authorUnknown = noop({
    status: 'author_check_error',
    notes: ["Could not read the author's other submissions or merged work from GitHub. Nothing was changed; the next run tries again."],
  });

  // ---- 3. exemption ---------------------------------------------------------------------------
  // A linked bond is always followed to its end: merging a PR turns its author into a CONTRIBUTOR.
  let exempt = previous.bond ? null : exemptionReason(config, submission);
  if (!previous.bond && !exempt) {
    if (input.vouch === 'vouched') exempt = 'exempt_vouched';
    else if (input.vouch !== 'denounced' && config.trustMergedElsewhere) {
      if (input.mergedElsewhere === null) return authorUnknown;
      if ((input.mergedElsewhere ?? 0) >= config.trustMergedElsewhere.pullRequests) exempt = 'exempt_track_record';
    }
  }
  if (exempt) {
    // A closed item is history: its record of what happened stays as it is.
    if (submission.state === 'closed') return noop({ status: 'exempt', reason: exempt, notes: [`No bond required (${exempt}); already closed, left as it is.`] });
    return {
      verdict: { status: 'exempt', reason: exempt, notes: [`No bond required (${exempt}).`] },
      actions: [
        ...labelActions(submission.labels, null),
        ...upsert({ ...base, status: 'exempt', state: { ...previous, since: null, need: null } }, true),
      ],
    };
  }

  // ---- 4. no valid bond -------------------------------------------------------------------------
  const bondId = input.bondId ?? bondIdFromBody(config, submission) ?? undefined;
  const ids = bondId ? { bondId } : {};
  if (!previous.bond && input.undecidedBefore === null) return authorUnknown;
  // The notice names an amount, and that promise holds: later it can only go down, as earlier submissions are decided.
  const asked = depositFor(config, repoInfo, input.undecidedBefore ?? 0);
  const need = previous.need !== null && previous.need < asked ? previous.need : asked;

  const { bondLookup } = input;
  const required = (reason: RequiredReason, note: string): Decision => {
    if (!repoInfo.active) {
      // The contract refuses new bonds, so asking for one, or closing for lack of one, would be unfair.
      return {
        verdict: { status: 'paused', reason, ...ids, notes: [`${note} The repo is inactive on the contract, so no bond is required.`] },
        actions: [
          ...labelActions(submission.labels, null),
          ...upsert({ ...base, status: 'paused', state: { ...previous, since: null, need: null } }, true),
        ],
      };
    }
    const verdict: Verdict = { status: 'required', reason, ...ids, notes: [note] };
    if (submission.state === 'closed' && !existingComment) return noop(verdict);

    const since = previous.since ?? now.toISOString();
    const deadline = new Date(new Date(since).getTime() + effectiveGraceHours(input) * 3_600_000);
    // Close only if an earlier run gave notice, never twice, and never when a maintainer has just accepted the bond.
    const canClose = reason !== 'already_settled' && !previous.closed;
    const closeNow = canClose && previous.since !== null && submission.state === 'open' && now >= deadline;
    const ctx: RenderContext = {
      ...base,
      status: 'required',
      reason,
      repoInfo,
      ...(bondLookup?.kind === 'ok' ? { bond: bondLookup.value } : {}),
      amount: need > repoInfo.minAmount ? need : repoInfo.minAmount,
      ...ids,
      priorUse: input.priorUse ?? [],
      graceDeadline: canClose ? deadline : null,
      state: { ...previous, since, need, closed: previous.closed ?? (closeNow ? 'grace_expired' : null) },
      isClosed: base.isClosed || closeNow,
    };
    return {
      verdict,
      actions: [
        ...labelActions(submission.labels, STATUS_LABEL.required!),
        ...upsert(ctx),
        ...(closeNow ? [{ type: 'close', reason: 'grace_expired' } as const] : []),
      ],
    };
  };

  if (!bondId) {
    return parseMarker(submission.body).kind === 'malformed'
      ? required('malformed_marker', 'Malformed Bond-Nonce line.')
      : required('missing_marker', 'No Bond-Nonce line in the description.');
  }
  if (!bondLookup || bondLookup.kind === 'error') {
    return noop({
      status: 'rpc_error',
      ...ids,
      notes: [`Could not read get_bond from the chain (${bondLookup?.kind === 'error' ? bondLookup.message : 'no result'}). Nothing was changed.`],
    });
  }
  if (bondLookup.kind === 'not_found') return required('bond_not_found', `No bond ${bondId} on chain.`);
  const bond = bondLookup.value;
  if (!bondFits(config, bond)) {
    return bond.repo.toLowerCase() !== config.repo.toLowerCase()
      ? required('wrong_repo', `Bond ${bondId} is for ${bond.repo}, not ${config.repo}.`)
      : required('wrong_maintainer', `Bond ${bondId} has a different maintainer.`);
  }
  // The minimum is not checked here: the contract enforced it when the bond was posted, and raising it later must not
  // touch open bonds. Only the extra asked from someone with several submissions waiting is checked, in step 5.

  // ---- 5. one bond, one submission ------------------------------------------------------------
  if (previous.bond !== bondId) {
    if (input.priorUse === null) {
      return noop({ status: 'reuse_check_error', ...ids, notes: ['Could not check whether this bond is used elsewhere. Nothing was changed; the next run tries again.'] });
    }
    if (input.priorUse.length > 0) {
      return required('nonce_reused', `Bond already used by ${input.priorUse.map((n) => `#${n}`).join(', ')}.`);
    }
    if (bond.status === 'Accepted') return required('already_settled', `Bond ${bondId} was already accepted when first seen here.`);
    if (bond.status === 'TimedOut') return required('already_refunded', `Bond ${bondId} was already refunded for lack of an answer when first seen here.`);
    if (bond.status === 'Open' && !leavesTimeToDecide(bond, now)) {
      return required('too_old', `Bond ${bondId} has less than half of its decision time left.`);
    }
    if (bond.status === 'Open' && need > repoInfo.minAmount && bond.amount < need) {
      return required('amount_too_low', `Bond ${bondId} holds ${bond.amount}, but ${need} is needed.`);
    }
  }

  // ---- 6. valid bond: status mapping -----------------------------------------------------------
  const status = BOND_STATUS[bond.status];
  const open = submission.state === 'open';
  const slashHandled = previous.closed === 'slashed' && previous.bond === bondId;
  const closeNow = status === 'slashed' && open && !slashHandled;
  const reopen = status === 'posted' && !open && previous.closed === 'grace_expired' && submission.closedByUs === true;
  // After a reopen the old reason no longer applies. A slash stays recorded so a maintainer's reopen is respected.
  let closed: CloseReason | null = !open && !reopen ? previous.closed : null;
  if (closeNow || slashHandled) closed = 'slashed';
  return {
    verdict: { status, bondId, notes: [`Bond ${bondId} is ${bond.status}.`] },
    actions: [
      ...(reopen ? [{ type: 'reopen' } as const] : []),
      ...labelActions(submission.labels, STATUS_LABEL[status]!),
      ...upsert({ ...base, status, bond, bondId, state: { closed, since: null, need: null, bond: bondId }, isClosed: (!open && !reopen) || closeNow }),
      ...(closeNow ? [{ type: 'close', reason: 'slashed' } as const] : []),
    ],
  };
}
