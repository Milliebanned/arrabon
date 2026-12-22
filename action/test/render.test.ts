import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, hasCommentMarker, readClosedFlag, COMMENT_MARKER } from '../src/core/render';

test('formatAmount uses 7 decimals', () => {
  assert.equal(formatAmount(10_000_000n), '1.0000000');
  assert.equal(formatAmount(1n), '0.0000001');
  assert.equal(formatAmount(0n), '0.0000000');
  assert.equal(formatAmount(123_456_789_012n), '12345.6789012');
});
test('comment marker and closed flag parsing', () => {
  assert.equal(hasCommentMarker(`${COMMENT_MARKER}\nx`), true);
  assert.equal(hasCommentMarker('plain'), false);
  assert.equal(readClosedFlag('<!-- submission-bond:closed=slashed -->'), 'slashed');
  assert.equal(readClosedFlag('<!-- submission-bond:closed=grace_expired -->'), 'grace_expired');
  assert.equal(readClosedFlag('<!-- submission-bond:closed=other -->'), null);
  assert.equal(readClosedFlag('nothing'), null);
});
