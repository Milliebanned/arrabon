import { StrKey, hash } from "@stellar/stellar-sdk";
import { fromHex, toHex } from "./bytes.js";
import { BOND_ID_DOMAIN, MAX_REPO_LEN, MIN_REPO_LEN } from "./constants.js";
import { ValidationError } from "./errors.js";

const REPO_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
/** "_" appears in Enterprise Managed User logins (name_company). */
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})(?:\[bot\])?$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const BOND_ID_RE = /^[0-9a-f]{64}$/;

/**
 * Validate the canonical on-chain repo spelling: lowercase ASCII letters, digits and "- _ .",
 * exactly one "/" (not first or last), 3-128 characters. Uppercase is rejected; use canonicalRepo to lowercase first.
 */
export function validateRepo(repo: string): string {
  const bad = repo.length < MIN_REPO_LEN || repo.length > MAX_REPO_LEN || !REPO_RE.test(repo);
  if (bad) throw new ValidationError(`Invalid repo "${repo}": expected lowercase "owner/name" (a-z, 0-9, "-", "_", "."; exactly one "/"; 3-128 characters).`);
  return repo;
}

/** Lowercase then validate. Every contract call must use this form. */
export function canonicalRepo(repo: string): string {
  return validateRepo(repo.trim().toLowerCase());
}

export function validateLogin(login: string): string {
  if (!LOGIN_RE.test(login)) throw new ValidationError(`Invalid GitHub login "${login}".`);
  return login;
}

/** Validate a nonce: 32 hex chars. Uppercase is accepted and lowercased. */
export function validateNonce(nonce: string): string {
  const n = nonce.trim().toLowerCase();
  if (!NONCE_RE.test(n)) throw new ValidationError("Invalid nonce: expected 32 hexadecimal characters.");
  return n;
}

export function validateBondId(id: string): string {
  const v = id.trim().toLowerCase();
  if (!BOND_ID_RE.test(v)) throw new ValidationError("Invalid bond id: expected 64 hexadecimal characters.");
  return v;
}

/** A fresh nonce: 16 random bytes as 32 lowercase hex chars. */
export function newNonce(): string {
  return toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
}

/** bond_id = SHA-256("submission-bond/v1|" + lower(repo) + "|" + lower(login) + "|" + nonce), as 64 hex chars. */
export function deriveBondId(repo: string, githubLogin: string, nonce: string): string {
  const r = canonicalRepo(repo);
  validateLogin(githubLogin);
  const n = validateNonce(nonce);
  const input = `${BOND_ID_DOMAIN}|${r}|${githubLogin.toLowerCase()}|${n}`;
  return toHex(hash(new TextEncoder().encode(input)));
}

export function bondIdToBytes(id: string): Uint8Array {
  return fromHex(validateBondId(id));
}

/** An account (G...) or contract (C...) address. */
export function isAddress(a: string): boolean {
  return StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
}
