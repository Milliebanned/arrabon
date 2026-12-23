import assert from 'node:assert/strict';
import { test } from 'node:test';
import { depositFor } from '../src/core/amount';
import { parseConfig } from '../src/core/config';
import { decide } from '../src/core/decide';
import { readState } from '../src/core/state';
import { isUndecided } from '../src/core/sweep';
import { parseVouchFile } from '../src/core/vouch';
import type { DecideInput, ExistingComment } from '../src/core/types';
import { CONTRACT, MAINTAINER, NOW, REPO, TOKEN, bondInfo, cfg, input, noticed, okConfig, repoInfo, submission } from './helpers';

const MIN = 10_000_000n;
const unpaid = submission({ body: 'x' });
const rules = okConfig({ trustMergedElsewhere: { pullRequests: 3, minStars: 100 }, repeatMultiplier: 2 });
const go = (over: Partial<DecideInput>) => decide(input({ config: rules, ...over }));
const comment = (d: ReturnType<typeof decide>) => d.actions.flatMap((a) => ('body' in a ? [a.body] : []))[0] ?? '';
const shown = (d: ReturnType<typeof decide>): ExistingComment => ({ id: 1, body: comment(d) });

// ---- merged work in other projects ----------------------------------------------------------------------
test('enough merged work elsewhere needs no deposit; one short does', () => {
  assert.equal(go({ submission: unpaid, mergedElsewhere: 3 }).verdict.reason, 'exempt_track_record');
  assert.deepEqual(go({ submission: unpaid, mergedElsewhere: 3 }).actions, [], 'and no comment');
  assert.equal(go({ submission: unpaid, mergedElsewhere: 2 }).verdict.status, 'required');
});
test('when GitHub cannot say, nobody is asked and nobody is waved through', () => {
  for (const over of [{ mergedElsewhere: null }, { mergedElsewhere: 0, undecidedBefore: null }]) {
    const d = go({ submission: unpaid, ...over });
    assert.deepEqual([d.verdict.status, d.actions], ['author_check_error', []]);
  }
});
test('a denounced person is not waved through by merged work', () => {
  assert.equal(go({ submission: unpaid, vouch: 'denounced', mergedElsewhere: 50 }).verdict.status, 'required');
});
test('a linked bond is followed to its end even if the author would now be exempt', () => {
  const linked = go({}).actions.length > 0 ? shown(go({})) : null;
  assert.equal(go({ existingComment: linked, mergedElsewhere: 9, vouch: 'vouched' }).verdict.status, 'posted');
});

// ---- the vouch list --------------------------------------------------------------------------------------
test('vouch file: the format of the real project', () => {
  const v = parseVouchFile('# comment\nmitchellh\n-github:badguy\r\n-github:slop Submitted endless slop\ngithub:Some-One details\ngitlab:other\n@at\n\nbad!name\n');
  assert.deepEqual([...v], [['mitchellh', 'vouched'], ['badguy', 'denounced'], ['slop', 'denounced'], ['some-one', 'vouched'], ['at', 'vouched']]);
});
test('vouch file: listed both ways means denounced', () => {
  assert.equal(parseVouchFile('a\n-a').get('a'), 'denounced');
  assert.equal(parseVouchFile('-a\na').get('a'), 'denounced');
});
test('a person vouched after the notice is released', () => {
  const d = go({ submission: submission({ body: 'x', labels: ['bond:required'] }), existingComment: noticed(2, { need: MIN }), vouch: 'vouched' });
  assert.equal(d.verdict.reason, 'exempt_vouched');
  assert.deepEqual(d.actions[0], { type: 'remove_label', label: 'bond:required' });
  assert.deepEqual(readState(comment(d)), { closed: null, since: null, need: null, bond: null });
});

// ---- the growing deposit ---------------------------------------------------------------------------------
test('the deposit doubles for each waiting submission and stops at 16 times', () => {
  const c = cfg({ repeatMultiplier: 2 });
  assert.deepEqual([0, 1, 2, 3, 4, 5, 99].map((n) => depositFor(c, repoInfo(), n) / MIN), [1n, 2n, 4n, 8n, 16n, 16n, 16n]);
  assert.deepEqual([1, 2, 3].map((n) => depositFor(cfg({ repeatMultiplier: 4 }), repoInfo(), n) / MIN), [4n, 16n, 16n]);
  assert.equal(depositFor(cfg({ repeatMultiplier: 1 }), repoInfo(), 99), MIN);
});
test('the notice names the higher amount, says why, and puts it in the command', () => {
  const b = comment(go({ submission: unpaid, undecidedBefore: 2 }));
  assert.match(b, /refundable deposit of \*\*4 testnet tokens\*\*/);
  assert.match(b, /usual deposit is 1 testnet tokens.*nobody has decided yet/);
  assert.match(b, /--login Octocat --amount 4\n/);
  assert.equal(readState(b).need, 4n * MIN);
  const first = comment(go({ submission: unpaid, undecidedBefore: 0 }));
  assert.doesNotMatch(first, /--amount|usual deposit/);
});
test('after the notice the amount can fall but never rise', () => {
  const notice = shown(go({ submission: unpaid, undecidedBefore: 1 }));
  assert.equal(readState(comment(go({ submission: unpaid, existingComment: notice, undecidedBefore: 0 }))).need, MIN);
  assert.equal(comment(go({ submission: submission({ body: 'x', labels: ['bond:required'] }), existingComment: notice, undecidedBefore: 4 })), '', 'nothing to change');
});
test('a deposit of the usual size does not cover a repeat, until the earlier ones are decided', () => {
  const low = go({ undecidedBefore: 1 });
  assert.deepEqual([low.verdict.status, low.verdict.reason], ['required', 'amount_too_low']);
  assert.match(comment(low), /description is 1 testnet tokens, and this submission needs 2 testnet tokens/);
  assert.equal(go({ undecidedBefore: 1, bondLookup: { kind: 'ok', value: bondInfo({ amount: 2n * MIN }) } }).verdict.status, 'posted');
  assert.equal(go({ existingComment: shown(low), undecidedBefore: 0 }).verdict.status, 'posted');
});
test('raising the minimum later does not touch a bond paid at the notice amount', () => {
  const d = go({ existingComment: noticed(2, { need: MIN }), repoLookup: { kind: 'ok', value: repoInfo({ minAmount: 5n * MIN }) } });
  assert.equal(d.verdict.status, 'posted');
});
test('once linked, the amount is never questioned again', () => {
  const linked = shown(go({}));
  assert.equal(go({ existingComment: linked, undecidedBefore: 4 }).verdict.status, 'posted');
});
test('what counts as waiting', () => {
  const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
  const than = { createdAt: at(0) };
  const s = (over: object) => isUndecided(submission({ createdAt: at(100), ...over }), than);
  assert.deepEqual(['bond:required', 'bond:posted', 'bond:accepted', 'bond:expired', 'bond:slashed'].map((l) => s({ labels: [l] })), [true, true, false, false, false]);
  assert.equal(s({ labels: ['bond:posted'], state: 'closed' }), true, 'closing it does not end the wait');
  assert.equal(s({ labels: [], state: 'closed', createdAt: at(1) }), false);
  assert.equal(s({ labels: [] }), false, 'an old item nobody was asked about');
  assert.equal(s({ labels: [], createdAt: at(1) }), true, 'a burst arrives before the first label');
  assert.equal(isUndecided(submission({ labels: [], createdAt: at(1) }), than, at(0.5)), false);
});

// ---- config ----------------------------------------------------------------------------------------------
test('config: defaults, off switches and bad values', () => {
  const parse = (over: object) => parseConfig(JSON.stringify({ version: 1, contract: CONTRACT, repo: REPO, maintainer: MAINTAINER, token: TOKEN, ...over }));
  const ok = (over: object) => { const r = parse(over); assert.equal(r.kind, 'ok'); return r.kind === 'ok' ? r.config : cfg(); };
  assert.deepEqual([ok({}).trustMergedElsewhere, ok({}).repeatMultiplier, ok({}).vouchFile], [{ pullRequests: 3, minStars: 100 }, 2, undefined]);
  assert.equal(ok({ trustMergedElsewhere: false }).trustMergedElsewhere, null);
  assert.equal(ok({ vouchFile: '.github/VOUCHED.td' }).vouchFile, '.github/VOUCHED.td');
  for (const bad of [{ trustMergedElsewhere: true }, { trustMergedElsewhere: null }, { trustMergedElsewhere: { pullRequests: 0, minStars: 1 } }, { trustMergedElsewhere: { pullRequests: 3 } }, { repeatMultiplier: 0 }, { repeatMultiplier: 1.5 }, { repeatMultiplier: 9 }, { vouchFile: '' }, { vouchFile: '/etc/x' }, { vouchFile: 3 }]) {
    assert.equal(parse(bad).kind, 'invalid', JSON.stringify(bad));
  }
});
