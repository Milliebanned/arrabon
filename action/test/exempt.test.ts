import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exemptionReason } from '../src/core/exempt';
import { cfg, submission } from './helpers';

const author = (login: string, association = 'NONE', type = 'User') => submission({ author: { login, association, type } });

test('trusted login, case-insensitive both ways', () => {
  assert.equal(exemptionReason(cfg({ trusted: ['Friend'] }), author('friend')), 'exempt_login');
  assert.equal(exemptionReason(cfg({ trusted: ['friend'] }), author('FRIEND')), 'exempt_login');
});
test('trusted association', () => {
  for (const a of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    assert.equal(exemptionReason(cfg(), author('x', a)), 'exempt_association');
  }
  assert.equal(exemptionReason(cfg(), author('x', 'member')), 'exempt_association');
});
test('untrusted associations are not exempt', () => {
  for (const a of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN']) {
    assert.equal(exemptionReason(cfg(), author('x', a)), null);
  }
});
test('narrowing trustedAssociations removes exemptions', () => {
  assert.equal(exemptionReason(cfg({ trustedAssociations: ['OWNER'] }), author('x', 'MEMBER')), null);
});
test('bot exempt only when listed, with or without [bot]', () => {
  assert.equal(exemptionReason(cfg({ trusted: [] }), author('dependabot[bot]', 'NONE', 'Bot')), null);
  assert.equal(exemptionReason(cfg({ trusted: ['dependabot[bot]'] }), author('dependabot[bot]', 'NONE', 'Bot')), 'exempt_login');
  assert.equal(exemptionReason(cfg({ trusted: ['dependabot'] }), author('dependabot[bot]', 'NONE', 'Bot')), 'exempt_login');
  assert.equal(exemptionReason(cfg({ trusted: ['Renovate'] }), author('renovate[bot]', 'NONE', 'Bot')), 'exempt_login');
});
test('a human cannot ride a bot entry (no suffix stripping for users)', () => {
  assert.equal(exemptionReason(cfg({ trusted: ['dependabot[bot]'] }), author('dependabot', 'NONE', 'User')), null);
});
