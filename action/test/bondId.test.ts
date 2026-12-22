import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bondIdInput, deriveBondId } from '../src/core/bondId';

const NONCE = '00112233445566778899aabbccddeeff';

test('SPEC section 3 test vector: input string is exactly as specified', () => {
  assert.equal(
    bondIdInput('acme/widgets', 'Octocat', NONCE),
    'submission-bond/v1|acme/widgets|octocat|00112233445566778899aabbccddeeff',
  );
});

test('SPEC section 3 test vector: SHA-256 computed independently in the test', () => {
  const expected = createHash('sha256')
    .update('submission-bond/v1|acme/widgets|octocat|00112233445566778899aabbccddeeff', 'utf8')
    .digest('hex');
  assert.match(expected, /^[0-9a-f]{64}$/);
  assert.equal(deriveBondId('acme/widgets', 'Octocat', NONCE), expected);
});

test('the vector digest is pinned so a change in the algorithm cannot pass silently', () => {
  // Pinned from `printf 'submission-bond/v1|acme/widgets|octocat|00112233445566778899aabbccddeeff' | shasum -a 256`
  assert.equal(deriveBondId('acme/widgets', 'Octocat', NONCE), PINNED);
});

test('repo and login are case-insensitive', () => {
  const a = deriveBondId('ACME/Widgets', 'OCTOCAT', NONCE);
  assert.equal(a, deriveBondId('acme/widgets', 'octocat', NONCE));
});

test('a different login, repo or nonce gives a different id', () => {
  const base = deriveBondId('acme/widgets', 'octocat', NONCE);
  assert.notEqual(base, deriveBondId('acme/widgets', 'someone-else', NONCE));
  assert.notEqual(base, deriveBondId('acme/other', 'octocat', NONCE));
  assert.notEqual(base, deriveBondId('acme/widgets', 'octocat', NONCE.replace('00', '01')));
});

test('bots with [bot] suffix keep the suffix in the hash input', () => {
  assert.equal(
    bondIdInput('a/b', 'Dependabot[bot]', NONCE),
    `submission-bond/v1|a/b|dependabot[bot]|${NONCE}`,
  );
});

const PINNED = 'd8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0';
