import * as core from '@actions/core';
import * as github from '@actions/github';
import { parseConfig } from './core/config';
import type { ConfigResult, Status } from './core/types';
import { SorobanChainReader } from './io/chain';
import { OctokitGitHub } from './io/github';
import { RepoLookupCache, processItem, type ItemResult, type RunDeps } from './io/process';

const SWEEP_EVENTS = new Set(['schedule', 'workflow_dispatch']);

function numberInput(name: string): number | undefined {
  const raw = core.getInput(name).trim();
  if (raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`input ${name} must be a positive number, got "${raw}"`);
  return n;
}

export async function run(): Promise<void> {
  const token = core.getInput('github-token', { required: true });
  const configPath = core.getInput('config-path') || '.github/submission-bond.json';
  const dryRun = core.getBooleanInput('dry-run');
  const commentWhenUnprotected = core.getBooleanInput('comment-when-unprotected');
  const graceOverride = numberInput('grace-hours');
  const maxItems = numberInput('max-items') ?? 100;

  const event = github.context.eventName;
  const handled =
    event === 'issues' || event === 'pull_request_target' || event === 'pull_request' || SWEEP_EVENTS.has(event);
  if (!handled) {
    core.warning(`Event "${event}" is not handled by submission-bond; nothing to do.`);
    return;
  }

  const { owner, repo } = github.context.repo;
  const fullRepo = `${owner}/${repo}`;
  const octokit = github.getOctokit(token);
  const gh = new OctokitGitHub(octokit, owner, repo);

  // The config always comes from the DEFAULT branch via the API, never from the pull request's code.
  const defaultBranch =
    (github.context.payload.repository as { default_branch?: string } | undefined)?.default_branch ??
    (await gh.getDefaultBranch());
  const text = await gh.getFileText(configPath, defaultBranch);
  const config: ConfigResult = parseConfig(text);

  let chain: SorobanChainReader | null = null;
  if (config.kind === 'ok') {
    try {
      chain = new SorobanChainReader({ rpcUrl: config.config.rpcUrl, contract: config.config.contract });
    } catch (e) {
      core.setFailed(`submission-bond config: ${(e as Error).message}`);
      core.setOutput('status', 'config_invalid');
      return;
    }
  }

  const deps: RunDeps = {
    gh,
    chain,
    repo: fullRepo,
    config,
    ...(graceOverride !== undefined ? { graceHoursOverride: graceOverride } : {}),
    commentWhenUnprotected,
    dryRun,
    now: () => new Date(),
    log: core,
  };
  const cache = new RepoLookupCache(deps);

  // ---- which submissions to look at -------------------------------------------------------------
  const payload = github.context.payload;
  let numbers: number[];
  if (event === 'issues' && payload.issue) {
    numbers = [payload.issue.number];
  } else if ((event === 'pull_request_target' || event === 'pull_request') && payload.pull_request) {
    numbers = [payload.pull_request.number];
  } else if (SWEEP_EVENTS.has(event)) {
    // Only run the sweep when the repo is protected; otherwise report once and stop.
    numbers = config.kind === 'ok' ? await gh.listOpenBondItems(maxItems) : [];
  } else {
    core.warning(`Event "${event}" carried no issue or pull request; nothing to do.`);
    return;
  }

  // ---- configuration problems are reported once, not per item -------------------------------
  if (config.kind === 'missing') {
    core.warning(`No ${configPath} on ${defaultBranch}: this repository is not protected. Nothing was changed.`);
    core.setOutput('status', 'unconfigured');
    return;
  }
  if (config.kind === 'invalid') {
    for (const e of config.errors) core.error(`${configPath}: ${e}`);
    core.setFailed(`${configPath} is invalid; nothing was changed.`);
    core.setOutput('status', 'config_invalid');
    return;
  }

  const results: ItemResult[] = [];
  let failures = 0;
  for (const n of numbers) {
    try {
      results.push(await processItem(deps, cache, n));
    } catch (e) {
      failures++;
      core.error(`#${n}: ${(e as Error).message}`);
    }
  }

  // ---- outputs and summary --------------------------------------------------------------------------
  const first = results[0]?.decision.verdict;
  const status: Status | 'none' = first?.status ?? 'none';
  core.setOutput('status', status);
  core.setOutput('bond-id', first?.bondId ?? '');
  core.setOutput('processed', String(results.length));
  core.setOutput('closed', String(results.filter((r) => r.applied.some((a) => a.type === 'close')).length));

  const unprotected = results.find((r) => r.decision.verdict.status === 'unprotected');
  if (unprotected) {
    core.warning(unprotected.decision.verdict.notes.join(' '));
  }

  await core.summary
    .addHeading('Submission Bond', 3)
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
