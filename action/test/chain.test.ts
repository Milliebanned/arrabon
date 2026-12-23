import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nativeToScVal, type rpc, xdr } from '@stellar/stellar-sdk';
import { decodeBond, decodeRepo, decodeStatus } from '../src/core/decode';
import { interpretSimulation, toResult } from '../src/io/chain';
import { MAINTAINER, PAYER, TOKEN } from './helpers';

// These tests use real SDK value encoders (nativeToScVal) so the decoding path is the real one.
const status = (tag: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(tag)]);
function structScVal(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const keys = Object.keys(fields).sort();
  return xdr.ScVal.scvMap(keys.map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })));
}
const addr = (a: string) => nativeToScVal(a, { type: 'address' });
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const u64 = (n: bigint) => nativeToScVal(n, { type: 'u64' });

const bondScVal = (st = 'Open') =>
  structScVal({
    repo: nativeToScVal('acme/widgets', { type: 'string' }),
    payer: addr(PAYER),
    maintainer: addr(MAINTAINER),
    token: addr(TOKEN),
    amount: i128(10_000_000n),
    created_at: u64(100n),
    deadline: u64(86_500n),
    status: status(st),
  });

const success = (retval: xdr.ScVal) =>
  ({ id: '1', latestLedger: 1, events: [], _parsed: true, transactionData: {} as never, minResourceFee: '0', result: { auth: [], retval } }) as unknown as rpc.Api.SimulateTransactionResponse;
const failure = (error: string) =>
  ({ id: '1', latestLedger: 1, events: [], _parsed: true, error }) as unknown as rpc.Api.SimulateTransactionResponse;

test('decodes a Bond struct as the contract returns it', () => {
  const out = interpretSimulation(success(bondScVal('Slashed')));
  assert.equal(out.kind, 'value');
  if (out.kind !== 'value') return;
  const b = decodeBond(out.native);
  assert.deepEqual(
    { ...b },
    { repo: 'acme/widgets', payer: PAYER, maintainer: MAINTAINER, token: TOKEN, amount: 10_000_000n, createdAt: 100n, deadline: 86_500n, status: 'Slashed' },
  );
});

test('decodes every BondStatus variant', () => {
  for (const s of ['Open', 'Accepted', 'Slashed', 'TimedOut'] as const) {
    const out = interpretSimulation(success(bondScVal(s)));
    assert.equal(out.kind === 'value' && decodeBond(out.native).status, s);
  }
});

test('decodes a RepoConfig struct', () => {
  const sc = structScVal({
    maintainer: addr(MAINTAINER), token: addr(TOKEN), min_amount: i128(5n), timeout_secs: u64(60n), active: xdr.ScVal.scvBool(true),
  });
  const out = interpretSimulation(success(sc));
  assert.equal(out.kind, 'value');
  if (out.kind === 'value') {
    const r = decodeRepo(out.native);
    assert.equal(r.maintainer, MAINTAINER);
    assert.equal(r.minAmount, 5n);
    assert.equal(r.active, true);
  }
});

test('contract error #4 on get_bond is "not found"; #2 on get_repo is "not found"', () => {
  const e4 = interpretSimulation(failure('HostError: Error(Contract, #4)\n\nEvent log (newest first):\n   0: ...'));
  assert.deepEqual(e4, { kind: 'contract_error', code: 4 });
  assert.deepEqual(toResult(e4, 4, decodeBond), { kind: 'not_found' });
  const e2 = interpretSimulation(failure('HostError: Error(Contract, #2)'));
  assert.deepEqual(toResult(e2, 2, decodeRepo), { kind: 'not_found' });
});

test('a different contract error is an error, not "not found"', () => {
  const r = toResult(interpretSimulation(failure('HostError: Error(Contract, #5)')), 4, decodeBond);
  assert.equal(r.kind, 'error');
});

test('non-contract simulation failures are errors (fail safe)', () => {
  const r = toResult(interpretSimulation(failure('HostError: Error(WasmVm, InvalidAction)')), 4, decodeBond);
  assert.equal(r.kind, 'error');
});

test('archived entries (restore needed) are errors, not "not found"', () => {
  const restore = { ...success(bondScVal()), restorePreamble: { minResourceFee: '1', transactionData: {} } } as unknown as rpc.Api.SimulateTransactionResponse;
  const r = toResult(interpretSimulation(restore), 4, decodeBond);
  assert.equal(r.kind, 'error');
  if (r.kind === 'error') assert.match(r.message, /archived/);
});

test('garbage return values are errors, not exceptions', () => {
  const r = toResult(interpretSimulation(success(xdr.ScVal.scvU32(7))), 4, decodeBond);
  assert.equal(r.kind, 'error');
  assert.throws(() => decodeStatus(['Bogus']));
  assert.throws(() => decodeStatus(null));
});

test('a response with no result is an error', () => {
  const r = toResult(interpretSimulation({ id: '1', latestLedger: 1, events: [], _parsed: true } as unknown as rpc.Api.SimulateTransactionResponse), 4, decodeBond);
  assert.equal(r.kind, 'error');
});

test('contract errors 11 to 13 (writer-only) and unknown codes are errors, never "not found"', () => {
  for (const code of [11, 12, 13, 99]) {
    const r = toResult(interpretSimulation(failure(`HostError: Error(Contract, #${code})`)), 4, decodeBond);
    assert.equal(r.kind, 'error', String(code));
  }
});

test('unknown extra fields in a struct are ignored', () => {
  const extra = { some_future_field: u64(1n) };
  const native = (sc: xdr.ScVal) => { const o = interpretSimulation(success(sc)); return o.kind === 'value' ? o.native : null; };
  const bond = structScVal({
    repo: nativeToScVal('a/b', { type: 'string' }), payer: addr(PAYER), maintainer: addr(MAINTAINER), token: addr(TOKEN), amount: i128(1n),
    created_at: u64(1n), deadline: u64(2n), status: status('Open'), ...extra,
  });
  assert.deepEqual(decodeBond(native(bond)), {
    repo: 'a/b', payer: PAYER, maintainer: MAINTAINER, token: TOKEN, amount: 1n, createdAt: 1n, deadline: 2n, status: 'Open',
  });
  const repo = structScVal({ maintainer: addr(MAINTAINER), token: addr(TOKEN), min_amount: i128(5n), timeout_secs: u64(60n), active: xdr.ScVal.scvBool(true), ...extra });
  assert.deepEqual(decodeRepo(native(repo)), { maintainer: MAINTAINER, token: TOKEN, minAmount: 5n, timeoutSecs: 60n, active: true });
});
