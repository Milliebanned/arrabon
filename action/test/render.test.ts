import { Asset } from '@stellar/stellar-sdk';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../src/core/decide';
import { PROJECT_URL, TESTNET_USDC, TESTNET_XLM, formatAmount, formatDuration } from '../src/core/render';
import { COMMENT_MARKER, EMPTY_STATE, hasCommentMarker, readState, withoutClosedFlag, writeHeader } from '../src/core/state';
import type { DecideInput } from '../src/core/types';
import { TOKEN, bondInfo, input, okConfig, repoInfo, submission } from './helpers';

const bodyOf = (over: Partial<DecideInput>) => {
  const a = decide(input(over)).actions.find((x) => x.type === 'create_comment');
  return a?.type === 'create_comment' ? a.body : '';
};
const unbonded = { bondLookup: undefined, submission: submission({ body: 'x' }) };

test('amounts and durations read naturally', () => {
  assert.deepEqual([10_000_000n, 15_000_000n, 1n, 0n, 123_456_789_012n].map(formatAmount), ['1', '1.5', '0.0000001', '0', '12345.6789012']);
  assert.deepEqual([259_200n, 86_400n, 7_200n, 60n, 90n].map(formatDuration), ['3 days', '1 day', '2 hours', '1 minute', '90 seconds']);
});

test('H1 state is read only from the anchored header', () => {
  const full = { closed: 'slashed', since: '2026-03-10T12:00:00.000Z', need: 40_000_000n, bond: 'a'.repeat(64) } as const;
  assert.deepEqual(readState(`${writeHeader(full)}text`), full);
  assert.deepEqual(readState(`${writeHeader(EMPTY_STATE)}text\n<!-- submission-bond:closed=slashed -->`), EMPTY_STATE);
  assert.deepEqual(readState(`hello\n${writeHeader(full)}`), EMPTY_STATE);
  assert.deepEqual(readState(`${COMMENT_MARKER}\n<!-- submission-bond:closed=other -->\n`), EMPTY_STATE);
  assert.deepEqual(readState(null), EMPTY_STATE);
  assert.deepEqual([hasCommentMarker(`${COMMENT_MARKER}\nx`), hasCommentMarker(`> ${COMMENT_MARKER}`)], [true, false]);
  assert.equal(withoutClosedFlag(`${writeHeader(full)}text`), `${writeHeader({ ...full, closed: null })}text`);
});

test('H6 the first comment gives a stranger everything needed', () => {
  const b = bodyOf(unbonded);
  assert.match(b, /Hi @Octocat, thanks for contributing/);
  assert.match(b, /\*\*1 testnet tokens\*\*/);
  assert.match(b, /You get it back/);
  assert.match(b, /If nobody decides within 1 day/);
  assert.ok(b.includes(`node dist/cli.js setup --token ${TOKEN}\nnode dist/cli.js post --repo acme/widgets --login Octocat\n`));
  assert.ok(!b.includes('--contract'), 'nobody is told to trust a contract named by a repo file');
  assert.ok(b.includes(PROJECT_URL));
  assert.doesNotMatch(b, /BOND_SECRET_KEY|export /);
  assert.match(b, /description\*\* of this issue \(not a comment\)/);
  assert.match(b, /closed automatically after \*\*2026-03-11 12:00 UTC\*\*/);
  assert.ok(b.includes(TOKEN));
  assert.doesNotMatch(b, /Start here|faucet/i, 'nothing is promised that is not configured');
});

test('H6 helpUrl comes before the command line when configured', () => {
  const b = bodyOf({ ...unbonded, config: okConfig({ helpUrl: 'https://help.example/bond' }) });
  const at = b.indexOf(`(https://help.example/bond?repo=acme%2Fwidgets&login=Octocat&item=${unbonded.submission.number}#post)`);
  assert.ok(at > 0 && at < b.indexOf('git clone'));
});

test('a posted bond links the maintainer to the help page, only when one is configured', () => {
  const posted = { bondLookup: { kind: 'ok' as const, value: bondInfo() } };
  assert.match(bodyOf({ ...posted, config: okConfig({ helpUrl: 'https://help.example/bond' }) }), /\[See this deposit on Stellar\]\(https:\/\/help\.example\/bond\?bond=[0-9a-f]{64}#check\)/);
  assert.doesNotMatch(bodyOf(posted), /See this deposit/);
});

test('maintainers are told how to answer while they still can', () => {
  const open = bodyOf({ bondLookup: { kind: 'ok', value: bondInfo() } });
  assert.match(open, /For maintainers\.\*\* Good work: add the label `accepted`\. Spam: add the label `spam`\. Then run `arrabon settle --repo acme\/widgets`/);
  assert.match(bodyOf({ bondLookup: { kind: 'ok', value: bondInfo() }, submission: submission({ kind: 'pull_request' }) }), /merge it, or add the label `accepted`/);
  assert.doesNotMatch(bodyOf({ bondLookup: { kind: 'ok', value: bondInfo({ deadline: 1n }) } }), /For maintainers/);
});

test('only pull requests are told that a comment triggers the check', () => {
  assert.doesNotMatch(bodyOf(unbonded), /leave any comment/);
  assert.match(bodyOf({ ...unbonded, submission: submission({ body: 'x', kind: 'pull_request' }) }), /leave any comment here/);
});

test('USDC is named, with the setup step and the faucet it needs', () => {
  assert.equal(TESTNET_USDC, new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5').contractId('Test SDF Network ; September 2015'));
  const b = bodyOf({ ...unbonded, config: okConfig({ token: TESTNET_USDC }), repoLookup: { kind: 'ok', value: repoInfo({ token: TESTNET_USDC }) } });
  assert.match(b, /\*\*1 testnet USDC\*\*/);
  assert.match(b, /cli\.js setup --token USDC\n/);
  assert.match(b, /https:\/\/faucet\.circle\.com/);
});

test('H6 native XLM is named and its free source given', () => {
  assert.equal(TESTNET_XLM, Asset.native().contractId('Test SDF Network ; September 2015'));
  const b = bodyOf({ ...unbonded, config: okConfig({ token: TESTNET_XLM }), repoLookup: { kind: 'ok', value: repoInfo({ token: TESTNET_XLM }) } });
  assert.match(b, /\*\*1 testnet XLM\*\*/);
  assert.match(b, /free testnet XLM from Stellar's faucet/);
});

test('a lost deposit: the comments say it is locked for good, before and after', () => {
  assert.ok(
    bodyOf(unbonded).includes(
      '**You lose it** only if a maintainer marks this submission as spam. That is their judgement, and there is no appeal. It is then locked in the contract for good: nobody receives it, including the maintainer.',
    ),
  );
  const slashed = bodyOf({ bondLookup: { kind: 'ok', value: bondInfo({ status: 'Slashed' }) } });
  assert.match(slashed, /is locked in the contract for good: nobody received it, including the maintainer\./);
  assert.doesNotMatch(slashed, /went to|refunded/);
});

test('an empty Bond-Nonce line gets a readable explanation', () => {
  assert.match(bodyOf({ ...unbonded, submission: submission({ body: 'Bond-Nonce:' }) }), /exactly 32 characters/);
});
