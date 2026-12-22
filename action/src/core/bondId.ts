import { createHash } from 'node:crypto';

export const BOND_ID_PREFIX = 'submission-bond/v1|';

/** SPEC section 3: SHA-256(utf8("submission-bond/v1|" + lower(repo) + "|" + lower(login) + "|" + nonce)). */
export function bondIdInput(repo: string, login: string, nonce: string): string {
  return `${BOND_ID_PREFIX}${repo.toLowerCase()}|${login.toLowerCase()}|${nonce}`;
}

export function deriveBondIdBytes(repo: string, login: string, nonce: string): Buffer {
  return createHash('sha256').update(bondIdInput(repo, login, nonce), 'utf8').digest();
}

/** 64 lowercase hex characters. */
export function deriveBondId(repo: string, login: string, nonce: string): string {
  return deriveBondIdBytes(repo, login, nonce).toString('hex');
}
