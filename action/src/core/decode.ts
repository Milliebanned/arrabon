import type { BondInfo, BondStatus, RepoInfo } from './types';

/**
 * Decoders for the values `scValToNative` yields for the contract's `RepoConfig` and `Bond` structs.
 * They throw on any shape they do not understand: an unreadable record must surface as an RPC/decoding
 * error (fail-safe), never as "no bond".
 */
function obj(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${what}: expected a struct`);
  return v as Record<string, unknown>;
}

function str(o: Record<string, unknown>, k: string): string {
  const v = o[k];
  if (typeof v !== 'string') throw new Error(`field ${k}: expected string`);
  return v;
}

function optionalStr(o: Record<string, unknown>, k: string): string | undefined {
  return o[k] === undefined ? undefined : str(o, k);
}

function big(o: Record<string, unknown>, k: string): bigint {
  const v = o[k];
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  throw new Error(`field ${k}: expected integer`);
}

function bool(o: Record<string, unknown>, k: string): boolean {
  const v = o[k];
  if (typeof v !== 'boolean') throw new Error(`field ${k}: expected boolean`);
  return v;
}

const STATUSES: readonly BondStatus[] = ['Open', 'Accepted', 'Slashed', 'TimedOut'];

/** A unit enum variant arrives as `['Open']` (scValToNative of a Vec[Symbol]) or occasionally as `'Open'`. */
export function decodeStatus(v: unknown): BondStatus {
  const tag = Array.isArray(v) && v.length === 1 ? v[0] : v;
  if (typeof tag === 'string' && (STATUSES as readonly string[]).includes(tag)) return tag as BondStatus;
  throw new Error(`unknown bond status: ${JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))}`);
}

export function decodeRepo(native: unknown): RepoInfo {
  const o = obj(native, 'RepoConfig');
  return {
    maintainer: str(o, 'maintainer'),
    token: str(o, 'token'),
    minAmount: big(o, 'min_amount'),
    timeoutSecs: big(o, 'timeout_secs'),
    active: bool(o, 'active'),
    slashTo: optionalStr(o, 'slash_to'),
  };
}

export function decodeBond(native: unknown): BondInfo {
  const o = obj(native, 'Bond');
  return {
    repo: str(o, 'repo'),
    payer: str(o, 'payer'),
    maintainer: str(o, 'maintainer'),
    token: str(o, 'token'),
    amount: big(o, 'amount'),
    createdAt: big(o, 'created_at'),
    deadline: big(o, 'deadline'),
    status: decodeStatus(o.status),
    slashTo: optionalStr(o, 'slash_to'),
  };
}
