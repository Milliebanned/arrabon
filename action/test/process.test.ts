import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveBondId } from '../src/core/bondId';
import { RepoLookupCache, processItem, type RunDeps } from '../src/io/process';
import { TestDoubleChain } from './doubles/test-double-chain';
import { TestDoubleGitHub } from './doubles/test-double-github';
import { MAINTAINER, NONCE, NOW, OTHER_MAINTAINER, REPO, bondInfo, okConfig, repoInfo } from './helpers';

const quiet = { info() {}, warning() {} };

function world(over: Partial<RunDeps> = {}) {
  const gh = new TestDoubleGitHub();
  const chain = new TestDoubleChain();
  chain.repos.set(TestDoubleChain.key(REPO, MAINTAINER), repoInfo());
  let now = NOW;
  const deps: RunDeps = {
    gh, chain, repo: REPO, config: okConfig(), commentWhenUnprotected: false, dryRun: false,
    now: () => now, log: quiet, ...over,
  };
  return {
    gh, chain, deps,
    advance(hours: number) { now = new Date(now.getTime() + hours * 3_600_000); },
    run: (n: number) => processItem(deps, new RepoLookupCache(deps), n),
  };
}
const bondFor = (login: string, nonce = NONCE) => deriveBondId(REPO, login, nonce);
const bondLabels = (gh: TestDoubleGitHub, n: number) => gh.items.get(n)!.labels.filter((l) => l.startsWith('bond:'));
const created = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

test('lifecycle: no bond -> posted -> accepted, one comment throughout, exactly one bond label', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: 'bug', createdAt: created(1) });
  await w.run(1);
  assert.deepEqual(bondLabels(w.gh, 1), ['bond:required']);
  assert.equal(w.gh.botComments(1).length, 1);

  w.gh.items.get(1)!.body = `bug\nBond-Nonce: ${NONCE}`;
  w.chain.bonds.set(bondFor('octocat'), bondInfo());
  await w.run(1);
  assert.deepEqual(bondLabels(w.gh, 1), ['bond:posted']);
  assert.equal(w.gh.botComments(1).length, 1, 'comment updated in place');

  w.chain.bonds.set(bondFor('octocat'), bondInfo({ status: 'Accepted' }));
  await w.run(1);
  assert.deepEqual(bondLabels(w.gh, 1), ['bond:accepted']);
  assert.match(w.gh.botComments(1)[0]!, /Bond accepted/);
  assert.equal(w.gh.items.get(1)!.state, 'open');
});

test('idempotent: a second run applies nothing, for every status', async () => {
  for (const status of ['Open', 'Accepted', 'Slashed', 'TimedOut'] as const) {
    const w = world();
    w.gh.addItem({ number: 1, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
    w.chain.bonds.set(bondFor('octocat'), bondInfo({ status }));
    const first = await w.run(1);
    assert.ok(first.applied.length > 0);
    const second = await w.run(1);
    assert.deepEqual(second.applied, [], status);
    assert.equal(w.gh.botComments(1).length, 1);
  }
});

test('idempotent for unbonded items, including after the closing run', async () => {
  const w = world();
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(30) });
  const first = await w.run(1);
  assert.ok(first.applied.some((a) => a.type === 'close'));
  const second = await w.run(1);
  assert.deepEqual(second.applied, []);
  assert.equal(w.gh.items.get(1)!.state, 'closed');
});

test('slash closes the item once; a maintainer reopen is respected on the next run', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
  w.chain.bonds.set(bondFor('octocat'), bondInfo({ status: 'Slashed' }));
  await w.run(1);
  assert.equal(w.gh.items.get(1)!.state, 'closed');
  assert.deepEqual(bondLabels(w.gh, 1), ['bond:slashed']);
  w.gh.items.get(1)!.state = 'open'; // maintainer reopens by hand
  const again = await w.run(1);
  assert.equal(w.gh.items.get(1)!.state, 'open');
  assert.ok(!again.applied.some((a) => a.type === 'close'));
});

test('scheduled sweep: stale unbonded item closes once grace passes; bonded items get their label refreshed', async () => {
  const w = world();
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(1) });
  w.gh.addItem({ number: 2, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
  w.chain.bonds.set(bondFor('octocat'), bondInfo());
  await w.run(1); await w.run(2);
  assert.equal(w.gh.items.get(1)!.state, 'open');

  w.advance(30);
  w.chain.bonds.set(bondFor('octocat'), bondInfo({ status: 'Accepted' }));
  const cache = new RepoLookupCache(w.deps);
  for (const n of await w.gh.listOpenBondItems(100)) await processItem(w.deps, cache, n);
  assert.equal(w.gh.items.get(1)!.state, 'closed');
  assert.deepEqual(bondLabels(w.gh, 2), ['bond:accepted']);
  assert.equal(w.gh.items.get(2)!.state, 'open');
});

test('get_repo is fetched once per run when a cache is shared', async () => {
  const w = world();
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(1) });
  w.gh.addItem({ number: 2, body: 'y', createdAt: created(1) });
  const cache = new RepoLookupCache(w.deps);
  await processItem(w.deps, cache, 1);
  await processItem(w.deps, cache, 2);
  assert.equal(w.chain.repoCalls, 1);
});

test('nonce reuse: the second submission with the same nonce is refused, the first is untouched', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(2) });
  w.gh.addItem({ number: 2, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
  w.chain.bonds.set(bondFor('octocat'), bondInfo());
  await w.run(1); await w.run(2);
  assert.deepEqual(bondLabels(w.gh, 1), ['bond:posted']);
  assert.deepEqual(bondLabels(w.gh, 2), ['bond:required']);
  assert.match(w.gh.botComments(2)[0]!, /already used on an earlier submission \(#1\)/);
  const rerun = await w.run(1);
  assert.deepEqual(rerun.applied, [], 'first submission stays valid on re-run');
});

test('nonce reuse across different authors: the other author has no bond for that nonce anyway', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'alice', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(2) });
  w.gh.addItem({ number: 2, author: { login: 'mallory', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
  w.chain.bonds.set(bondFor('alice'), bondInfo());
  await w.run(1); await w.run(2);
  assert.deepEqual(bondLabels(w.gh, 2), ['bond:required']);
  assert.match(w.gh.botComments(2)[0]!, /No bond was found on-chain/);
});

test('reuse search unavailable: still labels, does not close', async () => {
  const w = world();
  w.gh.searchBroken = true;
  w.gh.addItem({ number: 5, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
  w.chain.bonds.set(bondFor('octocat'), bondInfo());
  await w.run(5);
  assert.deepEqual(bondLabels(w.gh, 5), ['bond:posted']);
});

test('RPC down: nothing is mutated, nothing closes, even for an old unbonded item', async () => {
  const w = world();
  w.chain.down = 'connect ECONNREFUSED';
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(500), labels: ['bond:required'] });
  const r = await w.run(1);
  assert.equal(r.decision.verdict.status, 'rpc_error');
  assert.deepEqual(w.gh.mutations, []);
  assert.equal(w.gh.items.get(1)!.state, 'open');
});

test('RPC down only for get_bond: nothing is mutated', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'Octocat', type: 'User', association: 'NONE' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(500), labels: ['bond:posted'] });
  const orig = w.chain.getBond.bind(w.chain);
  w.chain.getBond = async () => ({ kind: 'error', message: 'HTTP 502' });
  const r = await w.run(1);
  w.chain.getBond = orig;
  assert.equal(r.decision.verdict.status, 'rpc_error');
  assert.deepEqual(w.gh.mutations, []);
});

test('another party registering the same name does not matter; a token mismatch makes it unprotected', async () => {
  const w = world();
  w.chain.repos.set(TestDoubleChain.key(REPO, OTHER_MAINTAINER), repoInfo({ maintainer: OTHER_MAINTAINER, token: OTHER_MAINTAINER }));
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(1) });
  const ok = await w.run(1);
  assert.equal(ok.decision.verdict.status, 'required', 'squatter entry is invisible: lookup is keyed by our maintainer');
  assert.deepEqual(w.chain.lastRepoCall, { repo: REPO, maintainer: MAINTAINER });

  const w2 = world();
  w2.chain.repos.set(TestDoubleChain.key(REPO, MAINTAINER), repoInfo({ token: OTHER_MAINTAINER }));
  w2.gh.addItem({ number: 1, body: 'x', createdAt: created(500) });
  const r = await w2.run(1);
  assert.equal(r.decision.verdict.reason, 'token_mismatch');
  assert.deepEqual(w2.gh.mutations, []);
  assert.equal(w2.chain.bondCalls, 0);
});

test('the contract is always called with the lowercase repo name', async () => {
  const w = world({ repo: 'Acme/Widgets' });
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(1) });
  await w.run(1);
  assert.equal(w.chain.lastRepoCall?.repo, 'acme/widgets');
});

test('repo not registered on chain: not protected, no mutations', async () => {
  const w = world();
  w.chain.repos.clear();
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(500) });
  const r = await w.run(1);
  assert.equal(r.decision.verdict.reason, 'repo_not_registered');
  assert.deepEqual(w.gh.mutations, []);
});

test('missing config: no chain access, no mutations', async () => {
  const w = world({ config: { kind: 'missing' }, chain: null });
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(500) });
  const r = await w.run(1);
  assert.equal(r.decision.verdict.status, 'unconfigured');
  assert.deepEqual(w.gh.mutations, []);
});

test('exempt authors cost no bond lookups and get no comment', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'maint', type: 'User', association: 'OWNER' }, body: `Bond-Nonce: ${NONCE}`, createdAt: created(1) });
  const r = await w.run(1);
  assert.equal(r.decision.verdict.status, 'exempt');
  assert.equal(w.chain.bondCalls, 0);
  assert.equal(w.gh.botComments(1).length, 0);
});

test('a wrong-case nonce and login still resolve to the same on-chain bond', async () => {
  const w = world();
  w.gh.addItem({ number: 1, author: { login: 'OcToCaT', type: 'User', association: 'NONE' }, body: `bond-nonce: ${NONCE.toUpperCase()}`, createdAt: created(1) });
  w.chain.bonds.set(bondFor('octocat'), bondInfo());
  await w.run(1);
  assert.deepEqual(bondLabels(w.gh, 1), ['bond:posted']);
});

test('dry-run: decisions are made, nothing is written', async () => {
  const w = world({ dryRun: true });
  w.gh.addItem({ number: 1, body: 'x', createdAt: created(500) });
  const r = await w.run(1);
  assert.ok(r.decision.actions.length > 0);
  assert.deepEqual(r.applied, []);
  assert.deepEqual(w.gh.mutations, []);
});

test('a user-forged comment with the hidden marker is ignored (only bot comments are updated)', async () => {
  const w = world();
  const item = w.gh.addItem({ number: 1, body: 'x', createdAt: created(1) });
  item.comments.push({ id: 7, body: '<!-- submission-bond:v1 -->\nforged', botAuthored: false });
  await w.run(1);
  assert.equal(item.comments.find((c) => c.id === 7)!.body.includes('forged'), true, 'forged comment untouched');
  assert.equal(w.gh.botComments(1).length, 1);
});

test('maintainer address in config is what is compared (sanity of the helpers)', () => {
  assert.notEqual(MAINTAINER, OTHER_MAINTAINER);
});
