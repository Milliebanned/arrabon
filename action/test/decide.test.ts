import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveBondId } from '../src/core/bondId';
import { decide } from '../src/core/decide';
import { COMMENT_MARKER } from '../src/core/render';
import type { Action, Decision } from '../src/core/types';
import {
  MAINTAINER, NONCE, NOW, OTHER_MAINTAINER, REPO, bondInfo, cfg, input, okConfig, repoInfo, submission,
} from './helpers';

const types = (d: Decision) => d.actions.map((a) => a.type);
const labelsAdded = (d: Decision) => d.actions.filter((a) => a.type === 'add_label').map((a) => (a as Extract<Action, { type: 'add_label' }>).label);
const labelsRemoved = (d: Decision) => d.actions.filter((a) => a.type === 'remove_label').map((a) => (a as Extract<Action, { type: 'remove_label' }>).label);
const commentBody = (d: Decision) => {
  const a = d.actions.find((x) => x.type === 'create_comment' || x.type === 'update_comment');
  return a && (a.type === 'create_comment' || a.type === 'update_comment') ? a.body : null;
};
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

// ---- SPEC 5: config rules ------------------------------------------------------------------------
test('5.0 missing config: not protected, nothing done', () => {
  const d = decide(input({ config: { kind: 'missing' } }));
  assert.equal(d.verdict.status, 'unconfigured');
  assert.deepEqual(d.actions, []);
});
test('5.0 invalid config: reported, nothing done', () => {
  const d = decide(input({ config: { kind: 'invalid', errors: ['x'] } }));
  assert.equal(d.verdict.status, 'config_invalid');
  assert.deepEqual(d.actions, []);
});
test('5.1 config repo must equal the real repository', () => {
  const d = decide(input({ config: okConfig({ repo: 'other/thing' }) }));
  assert.equal(d.verdict.status, 'config_invalid');
  assert.equal(d.verdict.reason, 'repo_mismatch');
  assert.deepEqual(d.actions, []);
});
test('5.1 repo comparison is case-insensitive', () => {
  const d = decide(input({ repo: 'ACME/Widgets' }));
  assert.equal(d.verdict.status, 'posted');
});
test('5.2 token on chain differs from the config token: not protected, nothing else done', () => {
  const d = decide(input({ repoLookup: { kind: 'ok', value: repoInfo({ token: OTHER_MAINTAINER }) }, submission: submission({ labels: ['bond:required'] }) }));
  assert.equal(d.verdict.status, 'unprotected');
  assert.equal(d.verdict.reason, 'token_mismatch');
  assert.deepEqual(d.actions, []);
  assert.match(d.verdict.notes.join(' '), /not protected/);
});
test('5.2 repo not registered: not protected, nothing done', () => {
  const d = decide(input({ repoLookup: { kind: 'not_found' } }));
  assert.equal(d.verdict.status, 'unprotected');
  assert.equal(d.verdict.reason, 'repo_not_registered');
  assert.deepEqual(d.actions, []);
});
test('5.2 unprotected + commentWhenUnprotected posts one explanatory comment', () => {
  const d = decide(input({ repoLookup: { kind: 'ok', value: repoInfo({ token: OTHER_MAINTAINER }) }, commentWhenUnprotected: true }));
  assert.deepEqual(types(d), ['create_comment']);
  assert.match(commentBody(d)!, /not protected/);
  assert.ok(commentBody(d)!.startsWith(COMMENT_MARKER));
});
test('5.2 unprotected never closes or labels, even when grace long expired', () => {
  const d = decide(input({
    repoLookup: { kind: 'ok', value: repoInfo({ token: OTHER_MAINTAINER }) },
    submission: submission({ body: 'no marker', createdAt: hoursAgo(1000), labels: ['bond:required'] }),
  }));
  assert.deepEqual(d.actions, []);
});

// ---- SPEC 5.3: exemption ---------------------------------------------------------------------------
test('5.3 trusted login (any case) is exempt: no bond lookup needed, no comment created', () => {
  const d = decide(input({ bondLookup: undefined, submission: submission({ author: { login: 'FRIEND', type: 'User', association: 'NONE' }, body: 'plain' }) }));
  assert.equal(d.verdict.status, 'exempt');
  assert.deepEqual(d.actions, []);
});
test('5.3 trusted association is exempt', () => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    const d = decide(input({ submission: submission({ author: { login: 'x', type: 'User', association }, body: 'plain' }) }));
    assert.equal(d.verdict.status, 'exempt', association);
  }
});
test('5.3 listed bot is exempt, unlisted bot is not', () => {
  const bot = (login: string) => submission({ body: 'x', author: { login, type: 'Bot', association: 'NONE' } });
  assert.equal(decide(input({ config: okConfig({ trusted: ['dependabot[bot]'] }), submission: bot('dependabot[bot]') })).verdict.status, 'exempt');
  assert.equal(decide(input({ submission: bot('dependabot[bot]') })).verdict.status, 'required');
});
test('5.3 exempt author: stale bond labels are removed, and an existing bot comment is refreshed (never created)', () => {
  const sub = submission({ author: { login: 'friend', type: 'User', association: 'NONE' }, labels: ['bug', 'bond:required', 'Bond:posted'] });
  const none = decide(input({ submission: sub }));
  assert.deepEqual(labelsRemoved(none).sort(), ['Bond:posted', 'bond:required']);
  assert.ok(!types(none).includes('create_comment'));
  const withComment = decide(input({ submission: sub, existingComment: { id: 5, body: `${COMMENT_MARKER}\nold` } }));
  assert.deepEqual(types(withComment).filter((t) => t.endsWith('comment')), ['update_comment']);
  assert.match(commentBody(withComment)!, /No bond needed/);
});
test('5.3 exempt: unrelated labels untouched', () => {
  const d = decide(input({ submission: submission({ author: { login: 'friend', type: 'User', association: 'NONE' }, labels: ['bug', 'help wanted'] }) }));
  assert.deepEqual(d.actions, []);
});

// ---- SPEC 6: validity ------------------------------------------------------------------------------
test('6.0 no marker -> bond:required + one comment with instructions', () => {
  const d = decide(input({ submission: submission({ body: 'please fix' }), bondLookup: undefined }));
  assert.equal(d.verdict.status, 'required');
  assert.equal(d.verdict.reason, 'missing_marker');
  assert.deepEqual(labelsAdded(d), ['bond:required']);
  const body = commentBody(d)!;
  assert.match(body, /bondctl post --repo acme\/widgets --login Octocat/);
  assert.doesNotMatch(body, /stellar contract invoke/);
  assert.match(body, /Bond-Nonce: <32 hex characters>/);
  assert.match(body, /BOND_CONTRACT=C/);
  assert.match(body, /before\*\*, or right after/);
  assert.match(body, /description\*\* of this issue/);
  assert.match(body, /not in a comment/);
  assert.match(body, /1\.0000000 tokens/);
  assert.match(body, /test token/i);
  assert.ok(!d.actions.some((a) => a.type === 'close'));
});
test('6.0 malformed marker -> required, comment quotes the bad line', () => {
  const d = decide(input({ submission: submission({ body: 'Bond-Nonce: 1234' }), bondLookup: undefined }));
  assert.equal(d.verdict.reason, 'malformed_marker');
  assert.match(commentBody(d)!, /found `1234`/);
});
test('6.2 BondNotFound -> required, comment shows the derived bond id', () => {
  const d = decide(input({ bondLookup: { kind: 'not_found' } }));
  assert.equal(d.verdict.status, 'required');
  assert.equal(d.verdict.reason, 'bond_not_found');
  assert.match(commentBody(d)!, new RegExp(deriveBondId(REPO, 'Octocat', NONCE)));
});
test('6.1 bond id uses lowercase repo+login and the nonce (SPEC test vector)', () => {
  const d = decide(input());
  assert.equal(d.verdict.bondId, 'd8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0');
  assert.equal(d.verdict.nonce, NONCE);
});
test('6.1 uppercase nonce in body yields the same bond id', () => {
  const d = decide(input({ submission: submission({ body: `Bond-Nonce: ${NONCE.toUpperCase()}` }) }));
  assert.equal(d.verdict.bondId, 'd8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0');
});
test('6.3 bond for another repo is invalid', () => {
  const d = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ repo: 'evil/other' }) } }));
  assert.equal(d.verdict.reason, 'wrong_repo');
  assert.equal(d.verdict.status, 'required');
});
test('6.3 bond repo comparison is case-insensitive', () => {
  const d = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ repo: 'ACME/Widgets' }) } }));
  assert.equal(d.verdict.status, 'posted');
});
test('6.3 bond held under another maintainer is invalid', () => {
  const d = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ maintainer: OTHER_MAINTAINER }) } }));
  assert.equal(d.verdict.reason, 'wrong_maintainer');
});
test('6.4 amount below repo min is invalid (open bond)', () => {
  const d = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ amount: 9_999_999n }) } }));
  assert.equal(d.verdict.reason, 'amount_too_low');
  assert.match(commentBody(d)!, /below this repository's minimum/);
});
test('6.4 amount exactly at min is valid', () => {
  assert.equal(decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ amount: 10_000_000n }) } })).verdict.status, 'posted');
});
test('6.4 raising min_amount later does not invalidate settled bonds (Accepted/Slashed/TimedOut), but an Open one below min is invalid', () => {
  const raised = { kind: 'ok' as const, value: repoInfo({ minAmount: 50_000_000n }) };
  for (const [status, expected] of [['Accepted', 'accepted'], ['Slashed', 'slashed'], ['TimedOut', 'expired']] as const) {
    const d = decide(input({ repoLookup: raised, bondLookup: { kind: 'ok', value: bondInfo({ status }) } }));
    assert.equal(d.verdict.status, expected, status);
  }
  const open = decide(input({ repoLookup: raised, bondLookup: { kind: 'ok', value: bondInfo({ status: 'Open' }) } }));
  assert.equal(open.verdict.reason, 'amount_too_low');
});
test('6.5 nonce used by an earlier submission -> required (nonce_reused)', () => {
  const d = decide(input({ earlierWithSameNonce: [3, 7] }));
  assert.equal(d.verdict.status, 'required');
  assert.equal(d.verdict.reason, 'nonce_reused');
  assert.match(commentBody(d)!, /#3, #7/);
});
test('6.5 only EARLIER submissions count (later or same number is ignored)', () => {
  assert.equal(decide(input({ earlierWithSameNonce: [10, 11, 99] })).verdict.status, 'posted');
});
test('6.5 reuse search unavailable: not blocked, but noted', () => {
  const d = decide(input({ earlierWithSameNonce: null }));
  assert.equal(d.verdict.status, 'posted');
  assert.match(d.verdict.notes.join(' '), /reuse was not checked/);
});

// ---- SPEC 6.6: status mapping -----------------------------------------------------------------------
for (const [chain, status, label] of [
  ['Open', 'posted', 'bond:posted'],
  ['Accepted', 'accepted', 'bond:accepted'],
  ['Slashed', 'slashed', 'bond:slashed'],
  ['TimedOut', 'expired', 'bond:expired'],
] as const) {
  test(`6.6 ${chain} -> ${label}`, () => {
    const d = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ status: chain }) } }));
    assert.equal(d.verdict.status, status);
    assert.deepEqual(labelsAdded(d), [label]);
    assert.equal(d.actions.filter((a) => a.type === 'create_comment').length, 1);
  });
}
test('6.6 Slashed closes an open issue (and a PR); the comment records the closure', () => {
  for (const kind of ['issue', 'pull_request'] as const) {
    const d = decide(input({ submission: submission({ kind }), bondLookup: { kind: 'ok', value: bondInfo({ status: 'Slashed' }) } }));
    assert.deepEqual(d.actions.find((a) => a.type === 'close'), { type: 'close', reason: 'slashed' });
    assert.match(commentBody(d)!, /submission-bond:closed=slashed/);
  }
});
test('6.6 Slashed on an already-closed item does not close again', () => {
  const d = decide(input({ submission: submission({ state: 'closed' }), bondLookup: { kind: 'ok', value: bondInfo({ status: 'Slashed' }) } }));
  assert.ok(!types(d).includes('close'));
});
test('6.6 Accepted / Open / TimedOut never close', () => {
  for (const status of ['Open', 'Accepted', 'TimedOut'] as const) {
    assert.ok(!types(decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ status }) } }))).includes('close'));
  }
});
test('6.6 Open bond past its decision window says anyone can claim_timeout', () => {
  const past = BigInt(Math.floor(NOW.getTime() / 1000) - 10);
  const d = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ deadline: past }) } }));
  assert.equal(d.verdict.status, 'posted');
  assert.match(commentBody(d)!, /claim_timeout/);
});

// ---- label hygiene -----------------------------------------------------------------------------------
test('exactly one bond:* label: stale ones are removed, others kept', () => {
  const d = decide(input({ submission: submission({ labels: ['bug', 'bond:required', 'bond:slashed'] }) }));
  assert.deepEqual(labelsRemoved(d).sort(), ['bond:required', 'bond:slashed']);
  assert.deepEqual(labelsAdded(d), ['bond:posted']);
});
test('label already present (any case) is not re-added', () => {
  const d = decide(input({ submission: submission({ labels: ['Bond:Posted'] }) }));
  assert.deepEqual(labelsAdded(d), []);
  assert.deepEqual(labelsRemoved(d), []);
});

// ---- grace / closing ----------------------------------------------------------------------------------
test('grace: unbonded item younger than graceHours stays open and the comment states the deadline', () => {
  const d = decide(input({ submission: submission({ body: 'x', createdAt: hoursAgo(23.9) }) }));
  assert.ok(!types(d).includes('close'));
  assert.match(commentBody(d)!, /closed automatically/);
  assert.match(commentBody(d)!, new RegExp(new Date(NOW.getTime() + 0.1 * 3_600_000).toISOString().slice(0, 16)));
});
test('grace: exactly at graceHours the item is closed', () => {
  const d = decide(input({ submission: submission({ body: 'x', createdAt: hoursAgo(24) }) }));
  assert.deepEqual(d.actions.find((a) => a.type === 'close'), { type: 'close', reason: 'grace_expired' });
  assert.match(commentBody(d)!, /submission-bond:closed=grace_expired/);
  assert.match(commentBody(d)!, /not be reopened automatically/);
});
test('grace: any invalid-bond reason is closed after grace (not found, wrong repo, low amount, reuse, malformed)', () => {
  const old = { createdAt: hoursAgo(25) };
  const cases = [
    input({ submission: submission({ ...old, body: 'Bond-Nonce: zz' }) }),
    input({ submission: submission(old), bondLookup: { kind: 'not_found' } }),
    input({ submission: submission(old), bondLookup: { kind: 'ok', value: bondInfo({ repo: 'a/b' }) } }),
    input({ submission: submission(old), bondLookup: { kind: 'ok', value: bondInfo({ amount: 1n }) } }),
    input({ submission: submission(old), earlierWithSameNonce: [2] }),
  ];
  for (const c of cases) assert.ok(types(decide(c)).includes('close'), c.submission.body);
});
test('grace: a VALID bond is never closed for age (posted/accepted/expired)', () => {
  for (const status of ['Open', 'Accepted', 'TimedOut'] as const) {
    const d = decide(input({ submission: submission({ createdAt: hoursAgo(10_000) }), bondLookup: { kind: 'ok', value: bondInfo({ status }) } }));
    assert.ok(!types(d).includes('close'), status);
  }
});
test('grace: config graceHours and the action override both apply (override wins)', () => {
  const sub = submission({ body: 'x', createdAt: hoursAgo(5) });
  assert.ok(!types(decide(input({ submission: sub }))).includes('close'));
  assert.ok(types(decide(input({ submission: sub, config: okConfig({ graceHours: 4 }) }))).includes('close'));
  assert.ok(types(decide(input({ submission: sub, graceHoursOverride: 2 }))).includes('close'));
  assert.ok(!types(decide(input({ submission: sub, config: okConfig({ graceHours: 4 }), graceHoursOverride: 100 }))).includes('close'));
  assert.ok(!types(decide(input({ submission: sub, graceHoursOverride: Number.NaN }))).includes('close'), 'invalid override ignored');
});
test('grace: already-closed item (closed by a human) is not closed again', () => {
  const d = decide(input({ submission: submission({ body: 'x', state: 'closed', createdAt: hoursAgo(999) }) }));
  assert.ok(!types(d).includes('close'));
});
test('reopen is NOT automatic and re-closing is not repeated: sticky closed flag blocks a second close', () => {
  const closedBefore = `${COMMENT_MARKER}\n<!-- submission-bond:closed=grace_expired -->\nold`;
  const d = decide(input({
    submission: submission({ body: 'x', state: 'open', createdAt: hoursAgo(999), labels: ['bond:required'] }),
    existingComment: { id: 1, body: closedBefore },
  }));
  assert.ok(!types(d).includes('close'), 'maintainer reopened it; we do not fight them');
  const slashed = decide(input({
    bondLookup: { kind: 'ok', value: bondInfo({ status: 'Slashed' }) },
    submission: submission({ state: 'open' }),
    existingComment: { id: 1, body: `${COMMENT_MARKER}\n<!-- submission-bond:closed=slashed -->\nold` },
  }));
  assert.ok(!types(slashed).includes('close'));
  // and the flag survives the rewrite of the comment
  assert.match(commentBody(slashed) ?? '<!-- submission-bond:closed=slashed -->', /closed=slashed/);
});
test('a bond added after the bot closed the item: label/comment update, but never reopened', () => {
  const d = decide(input({
    submission: submission({ state: 'closed', labels: ['bond:required'] }),
    existingComment: { id: 1, body: `${COMMENT_MARKER}\n<!-- submission-bond:closed=grace_expired -->\nold` },
  }));
  assert.equal(d.verdict.status, 'posted');
  assert.deepEqual(labelsAdded(d), ['bond:posted']);
  assert.match(commentBody(d)!, /closed earlier/);
  assert.ok(d.actions.every((a) => !(a.type as string).includes('reopen')));
});

// ---- RPC failure: fail safe ------------------------------------------------------------------------------
test('RPC down on get_repo: nothing is changed, even for an expired unbonded item', () => {
  const d = decide(input({
    repoLookup: { kind: 'error', message: 'timeout' },
    submission: submission({ body: 'x', createdAt: hoursAgo(1000), labels: ['bond:required'] }),
  }));
  assert.equal(d.verdict.status, 'rpc_error');
  assert.deepEqual(d.actions, []);
});
test('repoLookup missing entirely is treated as RPC failure', () => {
  const d = decide(input({ repoLookup: undefined }));
  assert.equal(d.verdict.status, 'rpc_error');
  assert.deepEqual(d.actions, []);
});
test('RPC down on get_bond: nothing is changed (no close for a slashed-looking or expired item)', () => {
  const d = decide(input({
    bondLookup: { kind: 'error', message: 'HTTP 503' },
    submission: submission({ createdAt: hoursAgo(1000), labels: ['bond:required'] }),
  }));
  assert.equal(d.verdict.status, 'rpc_error');
  assert.deepEqual(d.actions, []);
  assert.equal(d.verdict.bondId, 'd8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0');
});
test('RPC down does not matter for exempt authors or missing markers resolved without the chain bond', () => {
  assert.equal(decide(input({ bondLookup: undefined, submission: submission({ body: 'x' }) })).verdict.status, 'required');
  assert.equal(decide(input({ bondLookup: undefined, submission: submission({ author: { login: 'friend', type: 'User', association: 'NONE' } }) })).verdict.status, 'exempt');
});

// ---- idempotence ------------------------------------------------------------------------------------------------
test('feeding back the result produces no further actions (comment text is stable)', () => {
  for (const status of ['Open', 'Accepted', 'Slashed', 'TimedOut'] as const) {
    const first = decide(input({ bondLookup: { kind: 'ok', value: bondInfo({ status }) } }));
    const body = commentBody(first)!;
    const labels = labelsAdded(first);
    const second = decide(input({
      bondLookup: { kind: 'ok', value: bondInfo({ status }) },
      submission: submission({ labels, state: first.actions.some((a) => a.type === 'close') ? 'closed' : 'open' }),
      existingComment: { id: 9, body },
    }));
    assert.deepEqual(second.actions, [], status);
  }
});
test('changed status updates the SAME comment instead of adding another', () => {
  const first = decide(input({ submission: submission({ body: 'x' }) }));
  const d = decide(input({ existingComment: { id: 42, body: commentBody(first)! }, submission: submission({ labels: ['bond:required'] }) }));
  assert.equal(d.actions.filter((a) => a.type === 'create_comment').length, 0);
  assert.deepEqual(d.actions.find((a) => a.type === 'update_comment')?.type, 'update_comment');
  assert.equal((d.actions.find((a) => a.type === 'update_comment') as { id: number }).id, 42);
});

// ---- login case-insensitivity & misc -------------------------------------------------------------------------------
test('GitHub login case does not change the bond id', () => {
  const a = decide(input({ submission: submission({ author: { login: 'OCTOCAT', type: 'User', association: 'NONE' } }) }));
  const b = decide(input({ submission: submission({ author: { login: 'octocat', type: 'User', association: 'NONE' } }) }));
  assert.equal(a.verdict.bondId, b.verdict.bondId);
});
test('a bond belonging to another login is simply not found (different id)', () => {
  const mine = decide(input({ submission: submission({ author: { login: 'alice', type: 'User', association: 'NONE' } }) })).verdict.bondId;
  const theirs = decide(input({ submission: submission({ author: { login: 'bob', type: 'User', association: 'NONE' } }) })).verdict.bondId;
  assert.notEqual(mine, theirs);
});
test('a PR is treated like an issue and the comment says pull request', () => {
  const d = decide(input({ submission: submission({ kind: 'pull_request', body: 'x' }) }));
  assert.match(commentBody(d)!, /pull request/);
});
test('config used for the contract call is the one from the file (maintainer unchanged by lookup)', () => {
  assert.equal((cfg().maintainer), MAINTAINER);
});

test('unknown / writer-only contract errors never cause a destructive action (they are rpc_error)', () => {
  for (const code of [3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 99]) {
    const d = decide(input({
      bondLookup: { kind: 'error', message: `contract error #${code}` },
      submission: submission({ createdAt: hoursAgo(1000), labels: ['bond:required'] }),
    }));
    assert.equal(d.verdict.status, 'rpc_error', String(code));
    assert.deepEqual(d.actions, [], String(code));
  }
});
