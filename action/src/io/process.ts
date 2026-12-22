import { bondFits, bondIdFromBody, decide, rulesMatch } from '../core/decide';
import { exemptionReason } from '../core/exempt';
import { parseMarker } from '../core/marker';
import { readState, withoutClosedFlag } from '../core/state';
import type { Action, BondInfo, ChainResult, Decision, ConfigResult, ExistingComment, RepoInfo, Submission } from '../core/types';
import type { ChainReader, GitHubPort } from './ports';

export interface Logger {
  info(msg: string): void;
  warning(msg: string): void;
}

export interface RunDeps {
  gh: GitHubPort;
  /** Null when the config is not usable (no chain access is attempted). */
  chain: ChainReader | null;
  repo: string;
  config: ConfigResult;
  graceHoursOverride?: number;
  commentWhenUnprotected: boolean;
  dryRun: boolean;
  now: () => Date;
  log: Logger;
}

/** Fetches `get_repo` once per run and shares it between items. */
export class RepoLookupCache {
  private value: Promise<ChainResult<RepoInfo>> | null = null;
  constructor(
    private readonly deps: Pick<RunDeps, 'chain' | 'config'>,
  ) {}
  get(): Promise<ChainResult<RepoInfo>> | undefined {
    const { chain, config } = this.deps;
    if (!chain || config.kind !== 'ok') return undefined;
    this.value ??= chain.getRepo(config.config.repo.toLowerCase(), config.config.maintainer);
    return this.value;
  }
}

export interface ItemResult {
  number: number;
  decision: Decision;
  applied: Action[];
}

function describe(a: Action): string {
  switch (a.type) {
    case 'add_label':
      return `add label ${a.label}`;
    case 'remove_label':
      return `remove label ${a.label}`;
    case 'create_comment':
      return 'create comment';
    case 'update_comment':
      return `update comment ${a.id}`;
    case 'close':
      return `close (${a.reason})`;
    case 'reopen':
      return 'reopen';
  }
}

interface Facts {
  submission: Submission;
  comment: ExistingComment | null;
}
interface BondFacts {
  bondId?: string;
  bondLookup?: ChainResult<BondInfo>;
}

/**
 * Choose and read the bond to judge. A bond already linked in our comment stays linked, so editing the description or
 * renaming the account changes nothing. Only when that bond is over (slashed or expired) or no longer fits this repo can
 * a different one from the description take its place.
 */
async function lookUpBond(deps: RunDeps, chain: ChainReader, { submission, comment }: Facts): Promise<BondFacts> {
  if (deps.config.kind !== 'ok') return {};
  const cfg = deps.config.config;
  const linkedId = readState(comment?.body).bond;
  const bodyId = bondIdFromBody(cfg, submission);

  const linked: BondFacts = linkedId ? { bondId: linkedId, bondLookup: await chain.getBond(linkedId) } : {};
  const r = linked.bondLookup;
  const replaceable =
    !r || r.kind === 'not_found' || (r.kind === 'ok' && (!bondFits(cfg, r.value) || r.value.status === 'Slashed' || r.value.status === 'TimedOut'));
  if (!bodyId || bodyId === linkedId || !replaceable) return linked;

  const fromBody: BondFacts = { bondId: bodyId, bondLookup: await chain.getBond(bodyId) };
  return r?.kind === 'ok' && fromBody.bondLookup?.kind !== 'ok' ? linked : fromBody;
}

async function evaluate(deps: RunDeps, cache: RepoLookupCache, facts: Facts): Promise<Decision> {
  const { submission, comment } = facts;
  const repoLookup = await cache.get();
  let bond: BondFacts = {};
  let priorUse: number[] | null = [];
  if (deps.config.kind === 'ok' && deps.chain && repoLookup?.kind === 'ok' && rulesMatch(deps.config.config, repoLookup.value)) {
    const linkedId = readState(comment?.body).bond;
    if (linkedId || exemptionReason(deps.config.config, submission) === null) {
      bond = await lookUpBond(deps, deps.chain, facts);
      const marker = parseMarker(submission.body);
      if (bond.bondId && bond.bondId !== linkedId && bond.bondLookup?.kind === 'ok' && marker.kind === 'found') {
        priorUse = await deps.gh.findPriorUse({
          number: submission.number,
          login: submission.author.login,
          nonce: marker.nonce,
          bondId: bond.bondId,
        });
      }
    }
  }
  return decide({
    repo: deps.repo,
    config: deps.config,
    ...(deps.graceHoursOverride !== undefined ? { graceHoursOverride: deps.graceHoursOverride } : {}),
    ...(repoLookup ? { repoLookup } : {}),
    ...bond,
    priorUse,
    submission,
    existingComment: comment,
    now: deps.now(),
    commentWhenUnprotected: deps.commentWhenUnprotected,
  });
}

const sameFacts = (a: Facts, b: Facts): boolean =>
  a.submission.body === b.submission.body && a.submission.state === b.submission.state && a.comment?.body === b.comment?.body;

/**
 * Gather facts for one issue/PR, decide, and (unless dry-run) apply the resulting actions.
 * `listed` is the item as a sweep already read it, to save a request.
 */
export async function processItem(deps: RunDeps, cache: RepoLookupCache, number: number, listed?: Submission): Promise<ItemResult> {
  const read = async (): Promise<Facts> => ({ submission: await deps.gh.getSubmission(number), comment: await deps.gh.findBotComment(number) });
  // The list does not reliably say who closed an item, so closed ones are read again.
  let facts: Facts = listed?.state === 'open' ? { submission: listed, comment: await deps.gh.findBotComment(number) } : await read();
  let decision = await evaluate(deps, cache, facts);

  // Another run or the author may act at the same moment. Look again right before anything that is hard to undo.
  if (!deps.dryRun && decision.actions.some((a) => a.type === 'close' || a.type === 'reopen' || a.type === 'create_comment')) {
    const fresh = await read();
    if (!sameFacts(facts, fresh)) {
      facts = fresh;
      decision = await evaluate(deps, cache, facts);
    }
  }

  const { submission } = facts;
  const tag = `#${number} (${submission.kind}, @${submission.author.login})`;
  const { verdict } = decision;
  deps.log.info(`${tag}: ${verdict.status}${verdict.reason ? ` / ${verdict.reason}` : ''}`);
  const failed = verdict.status === 'rpc_error' || verdict.status === 'reuse_check_error';
  for (const n of verdict.notes) deps.log[failed ? 'warning' : 'info'](`${tag}: ${n}`);
  if (deps.dryRun) {
    for (const a of decision.actions) deps.log.info(`${tag}: [dry-run] would ${describe(a)}`);
    return { number, decision, applied: [] };
  }

  const applied: Action[] = [];
  const applyOne = async (action: Action): Promise<void> => {
    await deps.gh.apply(number, submission.kind, action);
    deps.log.info(`${tag}: ${describe(action)}`);
    applied.push(action);
  };
  for (let queue = decision.actions; queue.length > 0; queue = queue.slice(1)) {
    const action = queue[0]!;
    try {
      await applyOne(action);
    } catch (e) {
      if (action.type === 'reopen') {
        // For example a PR whose branch is gone. Still show the bond; a maintainer can take it from there.
        deps.log.warning(`${tag}: could not reopen: ${(e as Error).message}`);
        decision = await evaluate(deps, cache, { ...facts, submission: { ...submission, closedByUs: false } });
        queue = [action, ...decision.actions];
        continue;
      }
      if (action.type === 'close') {
        // The comment already records the closure. Take that back, or the next run would believe it and never close.
        const c = await deps.gh.findBotComment(number);
        if (c) await applyOne({ type: 'update_comment', id: c.id, body: withoutClosedFlag(c.body) });
      }
      throw e;
    }
  }
  return { number, decision, applied };
}
