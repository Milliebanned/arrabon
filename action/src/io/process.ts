import { deriveBondId } from '../core/bondId';
import { decide } from '../core/decide';
import { exemptionReason } from '../core/exempt';
import { parseMarker } from '../core/marker';
import type { Action, ChainResult, ConfigResult, Decision, RepoInfo } from '../core/types';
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
  }
}

/** Gather facts for one issue/PR, decide, and (unless dry-run) apply the resulting actions. */
export async function processItem(deps: RunDeps, cache: RepoLookupCache, number: number): Promise<ItemResult> {
  const submission = await deps.gh.getSubmission(number);
  const existingComment = await deps.gh.findBotComment(number);
  const repoLookup = await cache.get();

  let bondLookup: ChainResult<import('../core/types').BondInfo> | undefined;
  let earlier: number[] | null = [];

  if (deps.config.kind === 'ok' && deps.chain && repoLookup?.kind === 'ok') {
    const cfg = deps.config.config;
    const marker = parseMarker(submission.body);
    const needsBond =
      marker.kind === 'found' &&
      repoLookup.value.token === cfg.token &&
      exemptionReason(cfg, submission.author) === null;
    if (needsBond && marker.kind === 'found') {
      const bondId = deriveBondId(cfg.repo, submission.author.login, marker.nonce);
      bondLookup = await deps.chain.getBond(bondId);
      if (bondLookup.kind === 'ok') {
        earlier = await deps.gh.findEarlierWithNonce(marker.nonce, number);
      }
    }
  }

  const decision = decide({
    repo: deps.repo,
    config: deps.config,
    ...(deps.graceHoursOverride !== undefined ? { graceHoursOverride: deps.graceHoursOverride } : {}),
    ...(repoLookup ? { repoLookup } : {}),
    ...(bondLookup ? { bondLookup } : {}),
    earlierWithSameNonce: earlier,
    submission,
    existingComment,
    now: deps.now(),
    commentWhenUnprotected: deps.commentWhenUnprotected,
  });

  const tag = `#${number} (${submission.kind}, @${submission.author.login})`;
  deps.log.info(`${tag}: ${decision.verdict.status}${decision.verdict.reason ? ` / ${decision.verdict.reason}` : ''}`);
  for (const n of decision.verdict.notes) {
    if (decision.verdict.status === 'rpc_error') deps.log.warning(`${tag}: ${n}`);
    else deps.log.info(`${tag}: ${n}`);
  }

  const applied: Action[] = [];
  for (const action of decision.actions) {
    if (deps.dryRun) {
      deps.log.info(`${tag}: [dry-run] would ${describe(action)}`);
      continue;
    }
    await deps.gh.apply(number, submission.kind, action);
    deps.log.info(`${tag}: ${describe(action)}`);
    applied.push(action);
  }
  return { number, decision, applied };
}
