import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyHasNonce, parseMarker } from '../src/core/marker';

const N = '00112233445566778899aabbccddeeff';

test('finds a marker on its own line', () => {
  assert.deepEqual(parseMarker(`hello\nBond-Nonce: ${N}\nbye`), { kind: 'found', nonce: N });
});
test('marker at the very start and very end of the body', () => {
  assert.deepEqual(parseMarker(`Bond-Nonce: ${N}`), { kind: 'found', nonce: N });
  assert.deepEqual(parseMarker(`text\nBond-Nonce: ${N}`), { kind: 'found', nonce: N });
});
test('label is case-insensitive', () => {
  assert.deepEqual(parseMarker(`bond-nonce: ${N}`), { kind: 'found', nonce: N });
  assert.deepEqual(parseMarker(`BOND-NONCE:${N}`), { kind: 'found', nonce: N });
});
test('uppercase hex is normalised to lowercase', () => {
  assert.deepEqual(parseMarker(`Bond-Nonce: ${N.toUpperCase()}`), { kind: 'found', nonce: N });
});
test('surrounding whitespace is tolerated, CRLF too', () => {
  assert.deepEqual(parseMarker(`x\r\n   Bond-Nonce:   ${N}   \r\ny`), { kind: 'found', nonce: N });
  assert.deepEqual(parseMarker(`\tBond-Nonce:\t${N}\t`), { kind: 'found', nonce: N });
});
test('the first valid match wins', () => {
  const other = 'ffffffffffffffffffffffffffffffff';
  assert.deepEqual(parseMarker(`Bond-Nonce: ${N}\nBond-Nonce: ${other}`), { kind: 'found', nonce: N });
});
test('a malformed line before a valid one does not hide the valid one', () => {
  assert.deepEqual(parseMarker(`Bond-Nonce: nope\nBond-Nonce: ${N}`), { kind: 'found', nonce: N });
});
test('no marker', () => {
  assert.deepEqual(parseMarker('just text'), { kind: 'none' });
  assert.deepEqual(parseMarker(''), { kind: 'none' });
  assert.deepEqual(parseMarker(null), { kind: 'none' });
  assert.deepEqual(parseMarker(undefined), { kind: 'none' });
});
test('malformed: too short, too long, non-hex, empty', () => {
  assert.equal(parseMarker('Bond-Nonce: 0011').kind, 'malformed');
  assert.equal(parseMarker(`Bond-Nonce: ${N}00`).kind, 'malformed');
  assert.equal(parseMarker(`Bond-Nonce: ${N.slice(0, 31)}g`).kind, 'malformed');
  assert.equal(parseMarker('Bond-Nonce:').kind, 'malformed');
});
test('malformed reports the raw text, truncated', () => {
  const r = parseMarker(`Bond-Nonce: ${'z'.repeat(200)}`);
  assert.equal(r.kind, 'malformed');
  if (r.kind === 'malformed') assert.equal(r.raw.length, 80);
});
test('the marker must be a whole line (not inline in prose)', () => {
  assert.equal(parseMarker(`see Bond-Nonce: ${N} for details`).kind, 'none');
  assert.equal(parseMarker(`> Bond-Nonce: ${N}`).kind, 'none');
});
test('trailing text on the line makes it malformed, not valid', () => {
  assert.equal(parseMarker(`Bond-Nonce: ${N} extra`).kind, 'malformed');
});
test('bodyHasNonce matches only valid marker lines for that nonce', () => {
  assert.equal(bodyHasNonce(`a\nBond-Nonce: ${N}\n`, N), true);
  assert.equal(bodyHasNonce(`a\nbond-nonce: ${N.toUpperCase()}\n`, N), true);
  assert.equal(bodyHasNonce(`mentions ${N} in prose`, N), false);
  assert.equal(bodyHasNonce(null, N), false);
  assert.equal(bodyHasNonce(`Bond-Nonce: ${N}`, 'ffffffffffffffffffffffffffffffff'), false);
});
