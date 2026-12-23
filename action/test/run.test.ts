/**
 * End to end: the real `run()`, the real GitHub adapter and the real Octokit over a fake HTTP API, with a fake chain.
 * Test names start with the audit finding they guard.
 */
import * as github from '@actions/github';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deriveBondId } from '../src/core/bondId';
import { run } from '../src/run';
import { TestDoubleChain } from './doubles/test-double-chain';
import { BOT, TestDoubleGitHubApi } from './doubles/test-double-github-api';
import { CONTRACT, MAINTAINER, NONCE, NOW, REPO, TOKEN, bondInfo, postedAt, repoInfo } from './helpers';

const HOUR = 3_600_000;
const id = (login: string, nonce = NONCE) => deriveBondId(REPO, login, nonce);
const line = (nonce = NONCE) => `Bond-Nonce: ${nonce}`;
const OTHER_NONCE = 'f'.repeat(32);

// One directory for all tests: @actions/core remembers the summary file path.
const dir = mkdtempSync(join(tmpdir(), 'bond-run-'));

function world(config: Record<string, unknown> = {}) {
  let now = NOW;
  const api = new TestDoubleGitHubApi(REPO, () => now);
  const chain = new TestDoubleChain();
  const rules = (over = {}) => chain.repos.set(TestDoubleChain.key(REPO, MAINTAINER), repoInfo(over));
  rules();
  const setConfig = (over: Record<string, unknown>) =>
    api.files.set('.github/arrabon.json', JSON.stringify({ version: 1, contract: CONTRACT, repo: REPO, maintainer: MAINTAINER, token: TOKEN, ...over }));
  setConfig(config);

  async function fire(eventName: string, payload: Record<string, unknown> = {}, inputs: Record<string, string> = {}) {
    const out = join(dir, 'output');
    const summary = join(dir, 'summary');
    for (const f of [out, summary]) writeFileSync(f, '');
    for (const k of Object.keys(process.env)) if (k.startsWith('INPUT_')) delete process.env[k];
    const all = { 'github-token': 't', 'dry-run': 'false', 'comment-when-unprotected': 'false', ...inputs };
    for (const [k, v] of Object.entries(all)) process.env[`INPUT_${k.toUpperCase()}`] = v;
    Object.assign(process.env, { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, GITHUB_REPOSITORY: REPO });
    github.context.eventName = eventName;
    github.context.payload = payload as typeof github.context.payload;
    const log: string[] = [];
    const write = process.stdout.write;
    // Capture what the Action prints (strings) but let the test runner's own binary messages through.
    process.stdout.write = ((s: string | Uint8Array) => (typeof s === 'string' ? (log.push(s), true) : write.call(process.stdout, s))) as typeof write;
    const before = process.exitCode;
    let failed: boolean;
    try {
      await run({ octokit: api.octokit(), chain, now: () => now });
    } finally {
      process.stdout.write = write;
      failed = process.exitCode === 1;
      process.exitCode = before;
    }
    const outputs = Object.fromEntries([...readFileSync(out, 'utf8').matchAll(/^(.+?)<<(\S+)\n([\s\S]*?)\n\2$/gm)].map((m) => [m[1], m[3]]));
    return { failed, outputs, log: log.join(''), summary: readFileSync(summary, 'utf8') };
  }
  return {
    api, chain, rules, setConfig, fire,
    advance: (h: number) => { now = new Date(now.getTime() + h * HOUR); },
    ago: (h: number) => new Date(now.getTime() - h * HOUR).toISOString(),
    issue: (number: number, inputs?: Record<string, string>) => fire('issues', { issue: { number } }, inputs),
    sweep: (inputs?: Record<string, string>) => fire('schedule', {}, inputs),
    labels: (n: number) => api.items.get(n)!.labels,
    state: (n: number) => api.items.get(n)!.state,
  };
}

// ---- H1 ---------------------------------------------------------------------------------------------
test('H1 a state line smuggled in through the nonce does not disable enforcement, and nothing raw is echoed', async () => {
  const w = world();
  w.api.add({ number: 1, body: 'Bond-Nonce: <!-- submission-bond:closed=slashed --> `@org/team [x](https://evil.example)' });
  const first = await w.issue(1);
  const c = w.api.botComments(1)[0]!;
  assert.doesNotMatch(c, /evil|@org|closed=slashed/);
  assert.doesNotMatch(first.log, /evil/);
  w.advance(25);
  await w.sweep();
  assert.equal(w.state(1), 'closed');
});

// ---- H2 / H3 -----------------------------------------------------------------------------------------
test('H2 another account copying the nonce into an older item does not touch the real owner', async () => {
  const w = world();
  w.api.add({ number: 3, login: 'mallory', body: line() });
  w.api.add({ number: 9, login: 'victim', body: line() });
  w.chain.bonds.set(id('victim'), bondInfo());
  await w.issue(9);
  assert.deepEqual(w.labels(9), ['bond:posted']);
});
test('H3 the same author using one bond twice is refused', async () => {
  const w = world();
  w.api.add({ number: 1, body: line() });
  w.api.add({ number: 2, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.issue(1);
  await w.issue(2);
  assert.deepEqual([w.labels(1), w.labels(2)], [['bond:posted'], ['bond:required']]);
  assert.match(w.api.botComments(2)[0]!, /already belongs to #1/);
});
test('H3 editing the nonce out of the first item does not free the bond, open or accepted', async () => {
  for (const status of ['Open', 'Accepted'] as const) {
    const w = world();
    w.api.add({ number: 1, body: line() });
    w.chain.bonds.set(id('octocat'), bondInfo());
    await w.issue(1);
    w.chain.bonds.set(id('octocat'), bondInfo({ status }));
    w.api.items.get(1)!.body = 'edited';
    await w.issue(1);
    assert.deepEqual(w.labels(1), [status === 'Open' ? 'bond:posted' : 'bond:accepted'], 'stays linked');
    w.api.add({ number: 2, pr: true, body: line() });
    await w.sweep();
    assert.deepEqual(w.labels(2), ['bond:required'], status);
    w.advance(25);
    await w.sweep();
    assert.equal(w.state(2), 'closed', status);
  }
});
test('H3 an OLDER item cannot take a bond already linked to a newer one', async () => {
  const w = world({ repeatMultiplier: 1 });
  const old = w.api.add({ number: 1, body: 'x' });
  w.api.add({ number: 2, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.issue(2);
  old.body = line();
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:required']);
  assert.deepEqual(w.labels(2), ['bond:posted']);
});
test('H3 a bond already accepted when first seen is not credited, but never auto-closed either', async () => {
  const w = world();
  w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'Accepted' }));
  const r = await w.issue(1);
  assert.equal(r.outputs.status, 'required');
  assert.match(w.api.botComments(1)[0]!, /settled before it was linked/);
  w.advance(1000);
  await w.sweep();
  assert.equal(w.state(1), 'open');
});

// ---- H4 ------------------------------------------------------------------------------------------------
test('H4 an old item gets notice first and the full grace period from that notice', async () => {
  const w = world();
  w.api.add({ number: 1, body: 'typo fixed', createdAt: '2023-01-01T00:00:00Z' });
  await w.issue(1);
  assert.equal(w.state(1), 'open');
  w.advance(23);
  await w.sweep();
  assert.equal(w.state(1), 'open');
  w.advance(1);
  await w.sweep();
  assert.equal(w.state(1), 'closed');
});
test('H4 enforceFrom: items from before that date are never asked', async () => {
  const w = world({ enforceFrom: '2026-03-01' });
  w.api.add({ number: 1, createdAt: '2026-02-28T23:59:59Z' });
  w.api.add({ number: 2, createdAt: '2026-03-01T00:00:00Z' });
  const r = await w.issue(1);
  assert.equal(r.outputs.status, 'exempt');
  await w.sweep();
  assert.deepEqual([w.labels(1), w.labels(2)], [[], ['bond:required']]);
});
test('H4 without enforceFrom a sweep leaves an old backlog alone and says so', async () => {
  const w = world();
  w.api.add({ number: 1, createdAt: w.ago(24 * 8) });
  w.api.add({ number: 2, createdAt: w.ago(24 * 6) });
  const r = await w.sweep();
  assert.deepEqual([w.labels(1), w.labels(2)], [[], ['bond:required']]);
  assert.match(r.log, /Left 1 never-checked item/);
});

// ---- H5 / M1 / M7: the sweep ------------------------------------------------------------------------------
test('H5 pull requests work with the schedule alone: required, posted, accepted', async () => {
  const w = world();
  const pr = w.api.add({ number: 7, pr: true });
  await w.sweep();
  assert.deepEqual(w.labels(7), ['bond:required']);
  assert.match(w.api.botComments(7)[0]!, /description\*\* of this pull request/);
  pr.body = line();
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.sweep();
  assert.deepEqual(w.labels(7), ['bond:posted']);
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'Accepted' }));
  await w.sweep();
  assert.deepEqual(w.labels(7), ['bond:accepted']);
  assert.equal(w.api.botComments(7).length, 1);
});
test('H5 an item opened while the RPC was down is picked up later, and the outage is visible', async () => {
  const w = world();
  w.api.add({ number: 1 });
  w.chain.down = 'HTTP 503';
  const opened = await w.issue(1);
  assert.match(opened.log, /::warning::.*HTTP 503/);
  assert.match(opened.summary, /Check not completed for 1 item/);
  assert.equal(opened.outputs.unchecked, '1');
  const swept = await w.sweep();
  assert.match(swept.log, /::warning::Could not read this repository's rules/);
  assert.match(swept.summary, /Check not completed for any item/);
  assert.equal(swept.outputs.status, 'rpc_error');
  w.chain.down = null;
  await w.sweep();
  assert.deepEqual(w.labels(1), ['bond:required']);
});
test('H5 the sweep pages through every open item and skips exempt authors without a request each', async () => {
  const w = world({ repeatMultiplier: 1 });
  for (let n = 1; n <= 230; n++) w.api.add({ number: n, association: 'OWNER' });
  w.api.add({ number: 231, pr: true });
  await w.sweep();
  assert.deepEqual(w.labels(231), ['bond:required']);
  assert.equal(w.api.requests.filter((r) => r === 'GET /issues').length, 5, '3 open pages + 2 closed queries');
  assert.ok(!w.api.requests.includes('GET /issues/1/comments'));
});
test('M1 settled items do not starve new ones', async () => {
  const w = world();
  for (let n = 1; n <= 120; n++) w.api.add({ number: n, labels: ['bond:accepted'], createdAt: w.ago(50) });
  w.api.add({ number: 500, labels: ['bond:required'] });
  const r = await w.sweep();
  assert.equal(w.api.botComments(500).length, 1);
  assert.equal(r.outputs.processed, '1');
});
test('M7 a merged item waiting for a decision is still refreshed', async () => {
  const w = world();
  const pr = w.api.add({ number: 1, pr: true, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.sweep();
  Object.assign(pr, { state: 'closed', closedBy: 'maint', association: 'CONTRIBUTOR' });
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'Accepted' }));
  await w.sweep();
  assert.deepEqual(w.labels(1), ['bond:accepted']);
  assert.equal(w.state(1), 'closed');
});

// ---- H7 (H6 is in render.test.ts) ----------------------------------------------------------------------------
test('H7 an inactive repo neither asks nor closes; existing bonds are still followed', async () => {
  const w = world();
  w.api.add({ number: 1 });
  w.api.add({ number: 2, login: 'bonded', body: line() });
  w.chain.bonds.set(id('bonded'), bondInfo());
  await w.issue(1);
  await w.issue(2);
  w.rules({ active: false });
  w.advance(1000);
  w.api.add({ number: 3 });
  w.chain.bonds.set(id('bonded'), bondInfo({ status: 'Accepted' }));
  await w.sweep();
  assert.deepEqual([w.state(1), w.labels(1), w.labels(3)], ['open', [], []]);
  assert.match(w.api.botComments(1)[0]!, /paused/);
  assert.equal(w.api.botComments(3).length, 0);
  assert.deepEqual(w.labels(2), ['bond:accepted']);
  w.rules();
  await w.issue(1);
  assert.equal(w.state(1), 'open', 'a new notice starts a new grace period');
});

// ---- medium ----------------------------------------------------------------------------------------------------
test('M2 a slash closes even when the item was once closed for lack of a bond', async () => {
  const w = world();
  const i = w.api.add({ number: 1 });
  await w.issue(1);
  w.advance(25);
  await w.issue(1);
  assert.equal(w.state(1), 'closed');
  Object.assign(i, { state: 'open', body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.issue(1);
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'Slashed' }));
  await w.issue(1);
  assert.equal(w.state(1), 'closed');
  i.state = 'open';
  await w.issue(1);
  assert.equal(w.state(1), 'open', 'a maintainer reopening a slashed item is respected');
});
test('M3 raising the minimum does not touch an open bond', async () => {
  const w = world();
  w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  w.rules({ minAmount: 99_000_000n });
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:posted']);
});
test('M5 renaming the account keeps the linked bond', async () => {
  const w = world();
  const i = w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.issue(1);
  i.login = 'renamed';
  w.advance(100);
  await w.sweep();
  assert.deepEqual([w.labels(1), w.state(1)], [['bond:posted'], 'open']);
});
test('M6 only our own account, and only a comment that starts with the marker, counts as our comment', async () => {
  const w = world();
  w.api.add({ number: 1 });
  const foreign = w.api.comment(1, '<!-- submission-bond:v1 -->\nx', 'translate-bot[bot]');
  const quoting = w.api.comment(1, 'quoting: <!-- submission-bond:v1 -->', BOT);
  w.api.comment(1, '<!-- submission-bond:v1 -->\nx', 'mallory', 'User');
  for (let n = 0; n < 120; n++) w.api.comment(1, 'chatter', 'someone', 'User');
  await w.issue(1);
  await w.issue(1);
  assert.equal(foreign.body, '<!-- submission-bond:v1 -->\nx');
  assert.equal(quoting.body, 'quoting: <!-- submission-bond:v1 -->');
  assert.equal(w.api.comments.length, 124, 'exactly one comment added, found again on page 2');
});
test('M8 posting the bond after a grace close reopens the item, also for a PR seen only by the sweep', async () => {
  const w = world();
  const pr = w.api.add({ number: 1, pr: true });
  await w.sweep();
  w.advance(25);
  await w.sweep();
  assert.equal(w.state(1), 'closed');
  pr.body = line();
  pr.updatedAt = w.ago(0);
  w.chain.bonds.set(id('octocat'), bondInfo(postedAt(25)));
  await w.sweep();
  assert.deepEqual([w.state(1), w.labels(1)], ['open', ['bond:posted']]);
  assert.doesNotMatch(w.api.botComments(1)[0]!, /closed/);
});
test('M8 an item a maintainer closed is not reopened, and a failed reopen still shows the bond', async () => {
  for (const mode of ['maintainer', 'fails'] as const) {
    const w = world();
    const i = w.api.add({ number: 1 });
    await w.issue(1);
    w.advance(25);
    await w.issue(1);
    if (mode === 'maintainer') i.closedBy = 'maint';
    else w.api.failWhen = (m, p) => (m === 'PATCH' && p === '/issues/1' ? 422 : null);
    i.body = line();
    w.chain.bonds.set(id('octocat'), bondInfo(postedAt(25)));
    const r = await w.issue(1);
    assert.deepEqual([w.state(1), w.labels(1), r.failed], ['closed', ['bond:posted'], false], mode);
    assert.match(w.api.botComments(1)[0]!, /a maintainer can reopen it/);
  }
});
test('M9 the explanation is written before closing; a failed close is retried by the next run', async () => {
  const w = world();
  w.api.add({ number: 1 });
  await w.issue(1);
  w.advance(25);
  w.api.requests = [];
  w.api.failWhen = (m, p) => (m === 'PATCH' && p === '/issues/1' ? 500 : null);
  const r = await w.issue(1);
  assert.equal(r.failed, true);
  assert.match(w.api.requests.filter((x) => x.startsWith('PATCH'))[0]!, /comments/);
  w.api.failWhen = () => null;
  await w.issue(1);
  assert.equal(w.state(1), 'closed');
});
test('M10 dependency bots are exempt by default', async () => {
  const w = world();
  w.api.add({ number: 1, login: 'dependabot[bot]', type: 'Bot' });
  assert.equal((await w.issue(1)).outputs.status, 'exempt');
});
test('M11 people who already have merged work are exempt by default', async () => {
  const w = world();
  w.api.add({ number: 1, association: 'CONTRIBUTOR' });
  assert.equal((await w.issue(1)).outputs.status, 'exempt');
});
test('M12 when reuse cannot be checked, a new bond waits and a known one keeps its status', async () => {
  const w = world({ repeatMultiplier: 1 });
  w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  const listingFails = (_m: string, p: string) => (p === '/issues' ? 403 : null);
  w.api.failWhen = listingFails;
  const r = await w.issue(1);
  assert.equal(r.outputs.status, 'reuse_check_error');
  assert.match(r.summary, /Check not completed/);
  assert.deepEqual(w.labels(1), []);
  w.api.failWhen = () => null;
  await w.issue(1);
  w.api.failWhen = listingFails;
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:posted']);
});

// ---- low --------------------------------------------------------------------------------------------------------
test('race: a bond added while the run decides to close is seen before closing', async () => {
  const w = world();
  const i = w.api.add({ number: 1 });
  await w.issue(1);
  w.advance(25);
  w.chain.bonds.set(id('octocat'), bondInfo(postedAt(25)));
  let reads = 0;
  w.api.before = (m, p) => { if (m === 'GET' && p === '/issues/1/comments' && ++reads === 1) i.body = line(); };
  await w.issue(1);
  assert.deepEqual([w.state(1), w.labels(1)], ['open', ['bond:posted']]);
});
test('race: two runs on a new item leave one comment', async () => {
  const w = world();
  w.api.add({ number: 1 });
  let reads = 0;
  w.chain.getRepo = async () => {
    if (++reads === 1) w.api.comment(1, '<!-- submission-bond:v1 -->\nother run');
    return { kind: 'ok', value: repoInfo() };
  };
  await w.issue(1);
  assert.equal(w.api.botComments(1).length, 1);
});
test('race: when both runs already wrote a comment, the oldest stays and is kept up to date', async () => {
  const w = world();
  w.api.add({ number: 1, body: line() });
  // The other run's comment lands right after our last look, just before ours.
  w.api.before = (m, p) => {
    if (m === 'POST' && p === '/issues/1/comments' && w.api.comments.length === 0) w.api.comment(1, '<!-- submission-bond:v1 -->\nother run');
  };
  await w.issue(1);
  assert.deepEqual(w.api.botComments(1), ['<!-- submission-bond:v1 -->\nother run']);
  w.chain.bonds.set(id('octocat'), bondInfo());
  w.api.comment(1, '<!-- submission-bond:v1 -->\nleft over from an older version');
  await w.issue(1);
  assert.equal(w.api.botComments(1).length, 1);
  assert.match(w.api.botComments(1)[0]!, /Deposit locked/);
});
test('flood: a sweep stops before it uses up the hourly requests, and the next one goes on', async () => {
  const w = world();
  for (let n = 1; n <= 60; n++) w.api.add({ number: n, login: `new${n}` });
  w.api.requestsLeft = 250;
  const r = await w.sweep();
  const done = () => [...w.api.items.values()].filter((i) => i.labels.length > 0).length;
  assert.ok(w.api.requestsLeft! >= 80, `${w.api.requestsLeft} left for new submissions`);
  assert.ok(done() > 5 && done() < 60);
  assert.equal(Number(r.outputs.unchecked), 60 - done());
  assert.equal(r.failed, false);
  assert.match(r.summary, /left for the next run/);
  w.api.requestsLeft = 1000;
  await w.sweep();
  assert.equal(done(), 60);
});
test('a second bond replaces an expired one, but a lost line does not undo it', async () => {
  const w = world();
  const i = w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.issue(1);
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'TimedOut' }));
  i.body = line(OTHER_NONCE);
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:expired']);
  w.chain.bonds.set(id('octocat', OTHER_NONCE), bondInfo());
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:posted']);
});
test('v0.1.0 comments keep their bond after the upgrade', async () => {
  const w = world();
  w.api.add({ number: 1, body: line(), labels: ['bond:accepted'] });
  w.api.comment(1, `<!-- submission-bond:v1 -->\n### Bond accepted\n\nA maintainer accepted this submission and the deposit (\`${id('octocat')}\`) was refunded to the payer.\n\n---`);
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'Accepted' }));
  assert.equal((await w.issue(1)).outputs.status, 'accepted');
});

// ---- on-chain rules that differ from the config -----------------------------------------------------------------------
test('a different on-chain token makes the repo unprotected, for events and sweeps', async () => {
  const w = world();
  w.api.add({ number: 1 });
  w.rules({ token: CONTRACT });
  const e = await w.issue(1);
  assert.deepEqual([e.outputs.status, e.failed], ['unprotected', true], 'a project that is not protected must not look healthy');
  const s = await w.sweep();
  assert.deepEqual([s.outputs.status, s.failed], ['unprotected', true]);
  assert.match(s.summary, /not protected/);
  assert.deepEqual(w.labels(1), []);
  w.rules();
  assert.equal((await w.issue(1)).outputs.status, 'required');
});

// ---- routing --------------------------------------------------------------------------------------------------------
test('routing: PR events, manual runs, unhandled events, dry run', async () => {
  const w = world();
  w.api.add({ number: 1, pr: true });
  await w.fire('issues', { issue: { number: 1 } }, { 'dry-run': 'true' });
  assert.deepEqual([w.labels(1), w.api.comments.length], [[], 0]);
  const pr = await w.fire('pull_request_target', { pull_request: { number: 1 } });
  assert.equal(pr.outputs.status, 'required');
  assert.equal((await w.fire('workflow_dispatch')).outputs.processed, '1');
  w.api.requests = [];
  for (const [e, p] of [['watch', {}], ['issue_comment', {}], ['issues', {}]] as const) await w.fire(e, p);
  assert.deepEqual(w.api.requests, []);
});
test('routing: missing, invalid and foreign config; bad input', async () => {
  const w = world();
  w.api.add({ number: 1 });
  w.setConfig({ graceHours: -1 });
  const bad = await w.issue(1);
  assert.deepEqual([bad.failed, bad.outputs.status], [true, 'config_invalid']);
  w.setConfig({ repo: 'some/fork' });
  assert.deepEqual([(await w.issue(1)).failed, (await w.sweep()).failed], [true, true]);
  w.api.files.clear();
  const missing = await w.issue(1);
  assert.deepEqual([missing.failed, missing.outputs.status], [false, 'unconfigured']);
  assert.deepEqual(w.api.comments, []);
  await assert.rejects(w.issue(1, { 'max-items': 'x' }), /max-items/);
});
test('routing: one failing item does not stop the others, and the job fails', async () => {
  const w = world();
  w.api.add({ number: 1 });
  w.api.add({ number: 2 });
  w.api.failWhen = (_m, p) => (p === '/issues/1/comments' ? 500 : null);
  const r = await w.sweep();
  assert.equal(r.failed, true);
  assert.deepEqual(w.labels(2), ['bond:required']);
});

// ---- events that make up for GitHub's slow schedule -------------------------------------------------
test('a comment checks that one pull request', async () => {
  const w = world();
  w.api.add({ number: 1, pr: true, body: line() });
  w.api.add({ number: 2, body: 'x' });
  w.chain.bonds.set(id('octocat'), bondInfo());
  const r = await w.fire('issue_comment', { issue: { number: 1 } });
  assert.deepEqual([w.labels(1), w.labels(2), r.outputs.processed], [['bond:posted'], [], '1']);
});
test('a comment on an old or closed issue that was never checked changes nothing', async () => {
  const w = world();
  w.api.add({ number: 1, body: 'x', createdAt: w.ago(24 * 30) });
  w.api.add({ number: 2, body: 'x', state: 'closed' });
  for (const number of [1, 2]) await w.fire('issue_comment', { issue: { number } });
  assert.deepEqual([w.labels(1), w.labels(2), w.api.botComments(1), w.api.botComments(2)], [[], [], [], []]);
});
test('a comment on an item closed for lack of a bond reopens it once the bond is there', async () => {
  const w = world();
  w.api.add({ number: 1, body: 'x' });
  await w.issue(1);
  w.advance(25);
  await w.sweep();
  assert.equal(w.state(1), 'closed');
  w.api.items.get(1)!.body = line();
  w.chain.bonds.set(id('octocat'), bondInfo(postedAt(25)));
  await w.fire('issue_comment', { issue: { number: 1 } });
  assert.deepEqual([w.state(1), w.labels(1)], ['open', ['bond:posted']]);
});
test('a push checks everything', async () => {
  const w = world();
  w.api.add({ number: 1, body: 'x' });
  await w.fire('push', { ref: 'refs/heads/main' });
  assert.deepEqual(w.labels(1), ['bond:required']);
});

// ---- who pays, and how much -------------------------------------------------------------------------------------
test('people: merged work in established projects is found with one search, and own projects do not count', async () => {
  const w = world();
  w.api.mergedElsewhere.set('proven', [100, 5000, 250]);
  w.api.mergedElsewhere.set('nearly', [100, 5000, 99, 0]);
  w.api.add({ number: 1, login: 'Proven' });
  w.api.add({ number: 2, login: 'nearly' });
  await w.sweep();
  assert.deepEqual([w.labels(1), w.api.botComments(1).length, w.labels(2)], [[], 0, ['bond:required']]);
  assert.match(w.api.searches[0]!, /is:merged is:public author:Proven -user:Proven/);
  const n = w.api.searches.length;
  await w.issue(2);
  assert.equal(w.api.searches.length, n, 'not asked again after the notice');
});
test('people: many merges in one project, or merges by its own workflow, do not prove anything', async () => {
  const w = world();
  const practice = (n: number, by?: string) => ({ project: `practice/${n}`, stars: 57_000, ...(by ? { by } : {}) });
  w.api.mergedElsewhere.set('one-project', Array.from({ length: 50 }, () => practice(1)));
  w.api.mergedElsewhere.set('auto-merged', [practice(1, 'github-actions'), practice(2, 'github-actions'), practice(3, 'github-actions')]);
  w.api.mergedElsewhere.set('real', [practice(1), practice(2), practice(3)]);
  for (const [i, login] of ['one-project', 'auto-merged', 'real'].entries()) w.api.add({ number: i + 1, login });
  await w.sweep();
  assert.deepEqual([w.labels(1), w.labels(2), w.labels(3)], [['bond:required'], ['bond:required'], []]);
});
test('people: when the search fails nothing changes, and the next run asks', async () => {
  const w = world();
  w.api.add({ number: 1 });
  w.api.failWhen = (_m, p) => (p === '/graphql' ? 403 : null);
  const r = await w.issue(1);
  assert.equal(r.outputs.status, 'author_check_error');
  assert.match(r.summary, /Check not completed/);
  assert.deepEqual(w.labels(1), []);
  w.api.failWhen = () => null;
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:required']);
});
test('people: a burst of ten is priced 1, 2, 4, 8, 16, 16...; other authors pay the usual', async () => {
  const w = world();
  for (let n = 1; n <= 10; n++) w.api.add({ number: n, login: 'bulk', pr: true });
  w.api.add({ number: 11, login: 'other' });
  await w.sweep();
  const amounts = Array.from({ length: 11 }, (_, i) => /deposit of \*\*(\d+) testnet/.exec(w.api.botComments(i + 1)[0]!)![1]);
  assert.deepEqual(amounts, ['1', '2', '4', '8', '16', '16', '16', '16', '16', '16', '1']);
});
test('people: the amount falls once the earlier submission is accepted', async () => {
  const w = world();
  w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo());
  await w.issue(1);
  w.api.add({ number: 2 });
  await w.issue(2);
  assert.match(w.api.botComments(2)[0]!, /deposit of \*\*2 testnet/);
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'Accepted' }));
  await w.sweep();
  assert.match(w.api.botComments(2)[0]!, /deposit of \*\*1 testnet/, 'in the same run that notices the decision');
});
test('people: the vouch file is read from the default branch; a missing one only warns', async () => {
  const w = world({ vouchFile: '.github/VOUCHED.td' });
  w.api.add({ number: 1, login: 'Friendly' });
  w.api.add({ number: 2, login: 'slop' });
  w.api.mergedElsewhere.set('slop', [900, 900, 900]);
  w.api.files.set('.github/VOUCHED.td', 'friendly\n-github:slop Mass posting\n');
  await w.sweep();
  assert.deepEqual([w.labels(1), w.labels(2)], [[], ['bond:required']]);
  w.api.files.delete('.github/VOUCHED.td');
  const r = await w.issue(1);
  assert.match(r.log, /nobody counts as vouched/);
  assert.deepEqual(w.labels(1), ['bond:required']);
});

// ---- ways round the deposit, found by an outside review ------------------------------------------------------------
test('dodge: a deposit aged before use is refused, and the item closes like any unpaid one', async () => {
  for (const age of [13, 23.9, 30]) {
    const w = world();
    w.api.add({ number: 1, body: line() });
    w.chain.bonds.set(id('octocat'), bondInfo(postedAt(-age)));
    const r = await w.issue(1);
    assert.deepEqual([r.outputs.status, w.labels(1)], ['required', ['bond:required']], String(age));
    assert.match(w.api.botComments(1)[0]!, /less than half of its decision time/);
    w.advance(25);
    await w.sweep();
    assert.equal(w.state(1), 'closed');
  }
});
test('dodge: holding the line back until the deposit is nearly over does not help', async () => {
  const w = world();
  const i = w.api.add({ number: 1 });
  w.chain.bonds.set(id('octocat'), bondInfo(postedAt(0)));
  await w.issue(1);
  w.advance(23);
  i.body = line();
  await w.issue(1);
  assert.deepEqual(w.labels(1), ['bond:required']);
});
test('a deposit paid a little before or after opening counts, and once linked its age no longer matters', async () => {
  for (const h of [-11, 0]) {
    const w = world();
    w.api.add({ number: 1, body: line() });
    w.chain.bonds.set(id('octocat'), bondInfo(postedAt(h)));
    await w.issue(1);
    w.advance(12.5);
    await w.issue(1);
    assert.deepEqual(w.labels(1), ['bond:posted']);
  }
});
test('dodge: a deposit that was already refunded does not stop the item from closing', async () => {
  const w = world();
  w.api.add({ number: 1, body: line() });
  w.chain.bonds.set(id('octocat'), bondInfo({ status: 'TimedOut' }));
  await w.issue(1);
  assert.match(w.api.botComments(1)[0]!, /already paid back because nobody answered/);
  w.advance(25);
  await w.sweep();
  assert.equal(w.state(1), 'closed');
});
test('dodge: closing each item before opening the next, then reopening all, still costs more each time', async () => {
  const w = world();
  for (let n = 1; n <= 6; n++) {
    const i = w.api.add({ number: n, pr: true });
    await w.issue(n);
    Object.assign(i, { state: 'closed', closedBy: 'octocat' });
  }
  for (const i of w.api.items.values()) i.state = 'open';
  await w.sweep();
  const amounts = Array.from({ length: 6 }, (_, i) => /deposit of \*\*(\d+) testnet/.exec(w.api.botComments(i + 1)[0]!)![1]);
  assert.deepEqual(amounts, ['1', '2', '4', '8', '16', '16']);
});
test('a closed item keeps its record when its author becomes exempt later', async () => {
  const w = world();
  const i = w.api.add({ number: 1 });
  await w.issue(1);
  w.advance(25);
  await w.sweep();
  const before = w.api.botComments(1)[0];
  i.association = 'MEMBER';
  await w.issue(1);
  assert.equal(w.api.botComments(1)[0], before);
  i.state = 'open';
  await w.issue(1);
  assert.match(w.api.botComments(1)[0]!, /No deposit needed/);
});
