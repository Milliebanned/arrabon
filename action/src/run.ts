import * as core from '@actions/core';
import * as github from '@actions/github';
import { parseConfig } from './core/config';
import { rulesMatch } from './core/decide';
import { isBondLabel } from './core/labels';
import { DEFAULT_LOOKBACK_DAYS, planSweep } from './core/sweep';
import { parseVouchFile } from './core/vouch';
import type { ConfigResult, Status, Submission } from './core/types';
import { SorobanChainReader } from './io/chain';
import { DEFAULT_BOT_LOGIN, OctokitGitHub } from './io/github';
import type { ChainReader } from './io/ports';
import { RepoLookupCache, processItem, type ItemResult, type RunDeps } from './io/process';

const SWEEP_EVENTS = new Set(['schedule', 'workflow_dispatch', 'push']);
const PR_EVENTS = new Set(['pull_request_target', 'pull_request']);
/** Stop a run here, so that checks for new submissions still get through until GitHub's hourly allowance resets. */
const KEEP_REQUESTS = 100;
const UNCHECKED = new Set<Status>(['rpc_error', 'reuse_check_error', 'author_check_error']);

/** Replaceable for tests; the Action itself always uses the defaults. */
export interface RunOverrides {
  octokit?: ReturnType<typeof github.getOctokit>;
  chain?: ChainReader;
  now?: () => Date;
}

function numberInput(name: string): number | undefined {
  const raw = core.getInput(name).trim();
  if (raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`input ${name} must be a positive number, got "${raw}"`);
  return n;
}

function fail(status: Status, message: string): void {
  core.setOutput('status', status);
  core.setFailed(message);
}

export async function run(overrides: RunOverrides = {}): Promise<void> {
  const token = core.getInput('github-token', { required: true });
  const configPath = core.getInput('config-path') || '.github/arrabon.json';
  const botLogin = core.getInput('bot-login') || DEFAULT_BOT_LOGIN;
  const dryRun = core.getBooleanInput('dry-run');
  const commentWhenUnprotected = core.getBooleanInput('comment-when-unprotected');
  const graceOverride = numberInput('grace-hours');
  const maxItems = Math.max(1, Math.floor(numberInput('max-items') ?? 100));

  const { eventName: event, payload } = github.context;
  const sweep = SWEEP_EVENTS.has(event);
  // GitHub also sends issue_comment for comments on pull requests.
  const commented = event === 'issue_comment' ? payload.issue?.number : undefined;
  const number = event === 'issues' ? payload.issue?.number : PR_EVENTS.has(event) ? payload.pull_request?.number : undefined;
  if (!sweep && number === undefined && commented === undefined) {
    core.warning(`Event "${event}" is not handled by arrabon, or carried no issue or pull request; nothing to do.`);
    return;
  }

  const { owner, repo } = github.context.repo;
  const fullRepo = `${owner}/${repo}`;
  const gh = new OctokitGitHub(overrides.octokit ?? github.getOctokit(token), owner, repo, botLogin);

  // The config always comes from the DEFAULT branch via the API, never from the pull request's code.
  const defaultBranch =
    (payload.repository as { default_branch?: string } | undefined)?.default_branch ?? (await gh.getDefaultBranch());
  const config: ConfigResult = parseConfig(await gh.getFileText(configPath, defaultBranch));
  if (config.kind === 'missing') {
    core.warning(`No ${configPath} on ${defaultBranch}: this repository is not protected. Nothing was changed.`);
    core.setOutput('status', 'unconfigured');
    return;
  }
  if (config.kind === 'invalid') {
    for (const e of config.errors) core.error(`${configPath}: ${e}`);
    return fail('config_invalid', `${configPath} is invalid; nothing was changed.`);
  }
  const cfg = config.config;
  if (cfg.repo !== fullRepo.toLowerCase()) {
    return fail('config_invalid', `${configPath}: "repo" is ${cfg.repo} but this repository is ${fullRepo}. Nothing was changed.`);
  }
  let chain: ChainReader;
  try {
    chain = overrides.chain ?? new SorobanChainReader({ rpcUrl: cfg.rpcUrl, contract: cfg.contract });
  } catch (e) {
    return fail('config_invalid', `arrabon config: ${(e as Error).message}`);
  }

  let vouchText: string | null = null;
  if (cfg.vouchFile) {
    vouchText = await gh.getFileText(cfg.vouchFile, defaultBranch);
    if (vouchText === null) core.warning(`${cfg.vouchFile} does not exist on ${defaultBranch}, so nobody counts as vouched.`);
  }

  const now = overrides.now ?? (() => new Date());
  const deps: RunDeps = {
    gh,
    chain,
    repo: fullRepo,
    config,
    ...(vouchText !== null ? { vouched: parseVouchFile(vouchText) } : {}),
    ...(graceOverride !== undefined ? { graceHoursOverride: graceOverride } : {}),
    commentWhenUnprotected,
    dryRun,
    now,
    log: core,
  };
  const cache = new RepoLookupCache(deps);

  // ---- which submissions to look at -------------------------------------------------------------
  let work: Array<{ number: number; listed?: Submission }> = [];
  let repoProblem: Status | null = null;
  if (number !== undefined) {
    work = [{ number }];
  } else {
    // Without readable, matching rules nothing can be decided for any item, so say it once instead of once per item.
    const rules = await cache.get();
    if (!rules || rules.kind === 'error') {
      repoProblem = 'rpc_error';
      core.warning(`Could not read this repository's rules from the chain (${rules?.message ?? 'no result'}). No item was checked; the next run tries again.`);
    } else if (rules.kind === 'not_found' || !rulesMatch(cfg, rules.value)) {
      repoProblem = 'unprotected';
      core.setFailed(`The on-chain rules for ${cfg.repo} are missing or differ from ${configPath} (maintainer or token); it is not protected. Nothing was changed.`);
    } else {
      let open: Submission[];
      let closed: Submission[] = [];
      if (commented === undefined) {
        [open, closed] = [await gh.listOpen(), await gh.listClosedToRefresh(now())];
      } else {
        // The same choice as a full sweep, for one item: a comment on an old, never-checked issue must not start asking for a deposit.
        const item = await gh.getSubmission(commented);
        open = item.state === 'open' ? [item] : [];
        if (item.state === 'closed' && item.labels.some(isBondLabel)) closed = [item];
      }
      const plan = planSweep(open, closed, { config: cfg, now: now(), max: maxItems });
      work = plan.items.map((listed) => ({ number: listed.number, listed }));
      if (plan.skippedOld > 0) {
        core.info(
          `Left ${plan.skippedOld} never-checked item(s) older than ${DEFAULT_LOOKBACK_DAYS} days alone. Set "enforceFrom" in ${configPath} to choose the start date yourself.`,
        );
      }
    }
  }

  const results: ItemResult[] = [];
  let failures = 0;
  let postponed = 0;
  for (const [i, { number: n, listed }] of work.entries()) {
    if (work.length > 1 && gh.remainingRequests() < KEEP_REQUESTS) {
      postponed = work.length - i;
      core.warning(`GitHub allows only ${gh.remainingRequests()} more requests this hour. Left ${postponed} item(s) for the next run.`);
      break;
    }
    try {
      results.push(await processItem(deps, cache, n, listed));
    } catch (e) {
      failures++;
      core.error(`#${n}: ${(e as Error).message}`);
    }
  }

  // ---- outputs and summary --------------------------------------------------------------------------
  const first = results[0]?.decision.verdict;
  const unchecked = results.filter((r) => UNCHECKED.has(r.decision.verdict.status)).length;
  core.setOutput('status', repoProblem ?? first?.status ?? 'none');
  core.setOutput('bond-id', first?.bondId ?? '');
  core.setOutput('processed', String(results.length));
  core.setOutput('closed', String(results.filter((r) => r.applied.some((a) => a.type === 'close')).length));
  core.setOutput('unchecked', String(unchecked + postponed));
  if (first?.status === 'unprotected') {
    repoProblem = 'unprotected';
    core.setFailed(first.notes.join(' '));
  }

  core.summary.addHeading('Arrabon', 3);
  if (repoProblem === 'rpc_error' || unchecked > 0) {
    core.summary.addRaw(
      `⚠️ Check not completed for ${repoProblem ? 'any item' : `${unchecked} item(s)`}: the chain or GitHub could not be read. Nothing was changed for them; the next scheduled run tries again.`,
      true,
    );
  } else if (postponed > 0) {
    core.summary.addRaw(`⚠️ ${postponed} item(s) were left for the next run, because GitHub's hourly request limit was close.`, true);
  } else if (repoProblem) {
    core.summary.addRaw('⚠️ The on-chain rules are missing or differ from the config file, so this repository is not protected.', true);
  }
  await core.summary
    .addTable([
      [
        { data: 'Item', header: true },
        { data: 'Status', header: true },
        { data: 'Applied', header: true },
      ],
      ...results.map((r) => [
        `#${r.number}`,
        r.decision.verdict.status + (r.decision.verdict.reason ? ` (${r.decision.verdict.reason})` : ''),
        dryRun ? `dry-run: ${r.decision.actions.length} planned` : String(r.applied.length),
      ]),
    ])
    .write();

  if (failures > 0) core.setFailed(`${failures} item(s) failed to process; see errors above.`);
}
