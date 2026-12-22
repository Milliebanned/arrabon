import type { ConfigResult, RepoConfigFile } from './types';

export const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];
export const DEFAULT_GRACE_HOURS = 24;
const MAX_GRACE_HOURS = 24 * 365;

const KNOWN_ASSOCIATIONS = new Set([
  'OWNER',
  'MEMBER',
  'COLLABORATOR',
  'CONTRIBUTOR',
  'FIRST_TIME_CONTRIBUTOR',
  'FIRST_TIMER',
  'MANNEQUIN',
  'NONE',
]);

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const CANONICAL_REPO_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
// Format check only; the SDK verifies the strkey checksum when the value is used.
const CONTRACT_RE = /^C[A-Z2-7]{55}$/;
const ACCOUNT_RE = /^G[A-Z2-7]{55}$/;

function isLocalhost(url: URL): boolean {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

/** Parse and validate `.github/submission-bond.json`. `text === null` means the file does not exist. */
export function parseConfig(text: string | null): ConfigResult {
  if (text === null) return { kind: 'missing' };

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { kind: 'invalid', errors: [`not valid JSON: ${(e as Error).message}`] };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { kind: 'invalid', errors: ['top level must be a JSON object'] };
  }
  const o = raw as Record<string, unknown>;
  const errors: string[] = [];

  if (o.version !== 1) errors.push('"version" must be 1');

  const network = o.network ?? 'testnet';
  if (network !== 'testnet') errors.push('"network" must be "testnet" (the only network this version supports)');

  const rpcUrl = o.rpcUrl ?? DEFAULT_RPC_URL;
  if (typeof rpcUrl !== 'string') {
    errors.push('"rpcUrl" must be a string');
  } else {
    try {
      const u = new URL(rpcUrl);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalhost(u))) {
        errors.push('"rpcUrl" must use https (http is allowed only for localhost)');
      }
    } catch {
      errors.push('"rpcUrl" is not a valid URL');
    }
  }

  if (typeof o.contract !== 'string' || !CONTRACT_RE.test(o.contract)) {
    errors.push('"contract" must be a Soroban contract address starting with C (56 characters)');
  }
  if (typeof o.repo !== 'string' || !REPO_RE.test(o.repo)) {
    errors.push('"repo" must look like "owner/name"');
  } else if (!CANONICAL_REPO_RE.test(o.repo)) {
    errors.push(
      `"repo" must be written in lowercase because the contract stores names in one canonical lowercase spelling (use "${o.repo.toLowerCase()}")`,
    );
  } else if (o.repo.length < 3 || o.repo.length > 100) {
    errors.push('"repo" must be 3 to 100 characters');
  }
  if (typeof o.maintainer !== 'string' || !ACCOUNT_RE.test(o.maintainer)) {
    errors.push('"maintainer" must be a Stellar account address starting with G (56 characters)');
  }

  if (typeof o.token !== 'string' || !CONTRACT_RE.test(o.token)) {
    errors.push('"token" must be the bond token contract address starting with C (56 characters)');
  }

  const trusted = o.trusted ?? [];
  if (!Array.isArray(trusted) || !trusted.every((x) => typeof x === 'string' && x.trim() !== '')) {
    errors.push('"trusted" must be an array of non-empty strings');
  }

  const assoc = o.trustedAssociations ?? DEFAULT_ASSOCIATIONS;
  if (!Array.isArray(assoc) || !assoc.every((x) => typeof x === 'string')) {
    errors.push('"trustedAssociations" must be an array of strings');
  } else {
    const unknown = assoc.filter((a) => !KNOWN_ASSOCIATIONS.has(String(a).toUpperCase()));
    if (unknown.length > 0) errors.push(`"trustedAssociations" has unknown values: ${unknown.join(', ')}`);
  }

  const grace = o.graceHours ?? DEFAULT_GRACE_HOURS;
  if (typeof grace !== 'number' || !Number.isFinite(grace) || grace <= 0 || grace > MAX_GRACE_HOURS) {
    errors.push(`"graceHours" must be a number greater than 0 and at most ${MAX_GRACE_HOURS}`);
  }

  if (errors.length > 0) return { kind: 'invalid', errors };

  const config: RepoConfigFile = {
    version: 1,
    network: 'testnet',
    rpcUrl: rpcUrl as string,
    contract: o.contract as string,
    repo: o.repo as string,
    maintainer: o.maintainer as string,
    token: o.token as string,
    trusted: (trusted as string[]).map((s) => s.trim()),
    trustedAssociations: (assoc as string[]).map((s) => s.toUpperCase()),
    graceHours: grace as number,
  };
  return { kind: 'ok', config };
}
