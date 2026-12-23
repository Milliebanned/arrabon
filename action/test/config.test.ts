import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseConfig } from '../src/core/config';
import { CONTRACT, MAINTAINER, REPO, TOKEN } from './helpers';

const good = {
  version: 1,
  network: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  contract: CONTRACT,
  repo: 'acme/widgets',
  maintainer: MAINTAINER,
  token: TOKEN,
  trusted: ['Friend'],
  trustedAssociations: ['owner', 'member'],
  graceHours: 12,
};
const j = (o: unknown) => JSON.stringify(o);
const errs = (text: string | null) => {
  const r = parseConfig(text);
  assert.equal(r.kind, 'invalid');
  return r.kind === 'invalid' ? r.errors.join(' | ') : '';
};

test('missing file', () => assert.deepEqual(parseConfig(null), { kind: 'missing' }));

test('valid config; associations upper-cased', () => {
  const r = parseConfig(j(good));
  assert.equal(r.kind, 'ok');
  if (r.kind === 'ok') {
    assert.deepEqual(r.config.trustedAssociations, ['OWNER', 'MEMBER']);
    assert.equal(r.config.graceHours, 12);
    assert.deepEqual(r.config.trusted, ['Friend']);
  }
});

test('defaults: network, rpcUrl, trusted, associations, graceHours', () => {
  const { network, rpcUrl, trusted, trustedAssociations, graceHours, ...min } = good;
  void network; void rpcUrl; void trusted; void trustedAssociations; void graceHours;
  const r = parseConfig(j(min));
  assert.equal(r.kind, 'ok');
  if (r.kind === 'ok') {
    assert.equal(r.config.graceHours, 24);
    assert.equal(r.config.rpcUrl, 'https://soroban-testnet.stellar.org');
    assert.deepEqual(r.config.trustedAssociations, ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR']);
    assert.deepEqual(r.config.trusted, ['dependabot[bot]', 'renovate[bot]', 'github-actions[bot]']);
    assert.ok(!('helpUrl' in r.config) && !('enforceFrom' in r.config));
  }
});

test('malformed JSON, arrays and scalars are invalid, never a throw', () => {
  assert.match(errs('{not json'), /not valid JSON/);
  assert.match(errs('[]'), /JSON object/);
  assert.match(errs('42'), /JSON object/);
  assert.match(errs('null'), /JSON object/);
  assert.match(errs(''), /not valid JSON/);
});

test('each required field is validated', () => {
  assert.match(errs(j({ ...good, version: 2 })), /version/);
  assert.match(errs(j({ ...good, contract: 'GABC' })), /contract/);
  assert.match(errs(j({ ...good, contract: MAINTAINER })), /contract/);
  assert.match(errs(j({ ...good, repo: 'nonsense' })), /repo/);
  assert.match(errs(j({ ...good, repo: 'a/b/c' })), /repo/);
  assert.match(errs(j({ ...good, maintainer: CONTRACT })), /maintainer/);
  assert.match(errs(j({ ...good, maintainer: undefined })), /maintainer/);
});

test('token is required and must be a contract address', () => {
  assert.match(errs(j({ ...good, token: undefined })), /token/);
  assert.match(errs(j({ ...good, token: MAINTAINER })), /token/);
  assert.match(errs(j({ ...good, token: 'C123' })), /token/);
});

test('repo must be lowercase; the error names the fix', () => {
  assert.match(errs(j({ ...good, repo: 'Acme/Widgets' })), /lowercase.*"acme\/widgets"/);
  assert.match(errs(j({ ...good, repo: 'acme/WIDGETS' })), /lowercase/);
  assert.equal(parseConfig(j({ ...good, repo: 'a-b_c.d/e-f_g.h' })).kind, 'ok');
});

test('optional fields are validated when present', () => {
  assert.match(errs(j({ ...good, network: 'mainnet' })), /network/);
  assert.match(errs(j({ ...good, rpcUrl: 'http://example.com' })), /https/);
  assert.match(errs(j({ ...good, rpcUrl: 'nope' })), /valid URL/);
  assert.match(errs(j({ ...good, trusted: 'me' })), /trusted/);
  assert.match(errs(j({ ...good, trusted: [''] })), /trusted/);
  assert.match(errs(j({ ...good, trustedAssociations: ['KING'] })), /unknown values: KING/);
  assert.match(errs(j({ ...good, graceHours: 0 })), /graceHours/);
  assert.match(errs(j({ ...good, graceHours: -1 })), /graceHours/);
  assert.match(errs(j({ ...good, graceHours: '24' })), /graceHours/);
  assert.match(errs(j({ ...good, graceHours: 1e9 })), /graceHours/);
});

test('http is allowed only for localhost', () => {
  assert.equal(parseConfig(j({ ...good, rpcUrl: 'http://localhost:8000/rpc' })).kind, 'ok');
  assert.equal(parseConfig(j({ ...good, rpcUrl: 'http://127.0.0.1:8000' })).kind, 'ok');
});

test('all errors are reported at once', () => {
  const r = parseConfig(j({ version: 3, repo: 'x' }));
  assert.equal(r.kind, 'invalid');
  if (r.kind === 'invalid') assert.ok(r.errors.length >= 4);
});

test('repo names up to 128 characters are accepted, like the contract', () => {
  assert.equal(parseConfig(j({ ...good, repo: `a/${'b'.repeat(126)}` })).kind, 'ok');
  assert.match(errs(j({ ...good, repo: `a/${'b'.repeat(127)}` })), /128/);
});

test('helpUrl must be https and is normalised so it cannot break out of the link', () => {
  for (const bad of ['http://x.test', 'javascript:alert(1)', 'nope', 5, 'https://u:p@x.test']) assert.match(errs(j({ ...good, helpUrl: bad })), /helpUrl/);
  const r = parseConfig(j({ ...good, helpUrl: 'https://x.test/a> b' }));
  assert.equal(r.kind === 'ok' && r.config.helpUrl, 'https://x.test/a%3E%20b');
});

test('enforceFrom must be a real UTC date', () => {
  for (const ok of ['2026-12-22', '2026-12-22T09:00:00Z']) assert.equal(parseConfig(j({ ...good, enforceFrom: ok })).kind, 'ok');
  for (const bad of ['yesterday', '22/12/2026', '2026-13-01', 5, '2026-12-22T09:00:00']) assert.match(errs(j({ ...good, enforceFrom: bad })), /enforceFrom/);
});

test('unknown fields are ignored', () => {
  assert.deepEqual(parseConfig(j({ ...good, someOtherField: 'x' })), parseConfig(j(good)));
});

test('the shipped example is valid once its placeholders are filled in', () => {
  const o = JSON.parse(readFileSync('examples/arrabon.json', 'utf8')) as Record<string, unknown>;
  assert.deepEqual(['contract', 'repo', 'maintainer', 'token'].filter((k) => !(k in o)), []);
  assert.equal(parseConfig(j({ ...o, contract: CONTRACT, repo: 'acme/widgets', maintainer: MAINTAINER, token: TOKEN })).kind, 'ok');
});

test('an address with one wrong character is refused, not treated as an outage', () => {
  const typo = (a: string) => a.slice(0, 10) + (a[10] === 'A' ? 'B' : 'A') + a.slice(11);
  const base = { version: 1, contract: CONTRACT, repo: REPO, maintainer: MAINTAINER, token: TOKEN };
  for (const key of ['contract', 'maintainer', 'token'] as const) {
    const r = parseConfig(JSON.stringify({ ...base, [key]: typo(base[key]) }));
    assert.equal(r.kind, 'invalid', key);
  }
});
