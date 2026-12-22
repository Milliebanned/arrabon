/** Contract error codes 1-15 (docs/SPEC.md section 2, contracts/bond/src/lib.rs). */
export const CONTRACT_ERRORS = {
  1: { name: "RepoAlreadyRegistered", message: "This repository is already registered by this maintainer address." },
  2: { name: "RepoNotFound", message: "No such repository entry on the contract. Rules are keyed by (repo, maintainer): check the lowercase repo name and the maintainer address." },
  3: { name: "BondAlreadyExists", message: "A bond with this id already exists. Use a fresh nonce for every submission." },
  4: { name: "BondNotFound", message: "No bond with this id exists. Check the repo, GitHub login and nonce; the bond id depends on all three." },
  5: { name: "BondNotOpen", message: "The bond is no longer open (it was already accepted, slashed or timed out)." },
  6: { name: "AmountTooLow", message: "The amount is below the repository's minimum bond." },
  7: { name: "DecisionWindowClosed", message: "The maintainer's decision window has closed. Accept and slash are no longer possible; anyone can claim a timeout refund for the payer." },
  8: { name: "DecisionWindowStillOpen", message: "The decision window is still open, so the timeout refund cannot be claimed yet." },
  9: { name: "InvalidConfig", message: "Invalid configuration: the repo name must be 3-128 characters, the minimum positive, the window between 60 seconds and 30 days, and the slash recipient must be neither the maintainer nor the bond contract." },
  10: { name: "RepoInactive", message: "The maintainer has switched this repository off; new bonds are refused." },
  11: { name: "TokenMismatch", message: "The token named in the call is not the token this repository uses." },
  12: { name: "LockupTooLong", message: "The repository's decision window is longer than the maximum lock-up you allowed, so your deposit could be locked longer than you accepted. Raise --max-lockup only if you accept that." },
  13: { name: "UnsupportedToken", message: "The contract did not end up holding exactly the deposit amount (for example a token that takes a transfer fee). This token cannot be used for bonds." },
  14: { name: "SlashToMismatch", message: "The repository's slash recipient is not the one named in the call or in its config file. The rules may have just changed; check them before posting." },
  15: { name: "RecipientCannotReceive", message: "The slash recipient cannot hold this token (for example it has no trustline), or the token address is not a token contract." },
} as const;

export type ContractErrorCode = keyof typeof CONTRACT_ERRORS;

/** Enough to find, attach or safely retry a bond whose posting did not end in a clean success. */
export interface Recovery {
  nonce: string;
  /** The line to paste into the issue or pull request if the bond did land. */
  marker: string;
  bondId: string;
  hash?: string;
  explorerUrl?: string;
  /** "no": nothing was signed or the network refused it. "failed": it can no longer take effect. "maybe": it may still land or have landed. */
  submitted: "no" | "failed" | "maybe";
  advice: string;
}

/** Base class for every error this package throws on purpose. */
export class BondError extends Error {
  readonly kind: string;
  /** Set on every error raised by postBond once a nonce exists: what is needed to find or resume that bond. */
  recovery?: Recovery;
  constructor(kind: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = kind;
    this.kind = kind;
  }
}

/** A numbered error returned by the Soroban contract. */
export class ContractError extends BondError {
  readonly code: number;
  constructor(code: number, options?: { cause?: unknown }) {
    const known = CONTRACT_ERRORS[code as ContractErrorCode];
    super(known?.name ?? "ContractError", known ? known.message : `The contract returned unknown error code ${code}.`, options);
    this.code = code;
  }
}

/** Bad user input (arguments, amounts, ids). */
export class ValidationError extends BondError {
  constructor(message: string) {
    super("ValidationError", message);
  }
}

/** Missing or malformed configuration (contract id, rpc url, secret key). */
export class ConfigError extends BondError {
  constructor(message: string) {
    super("ConfigError", message);
  }
}

/** The amount is larger than the spending cap. */
export class AmountCapError extends BondError {
  constructor(message: string) {
    super("AmountCapError", message);
  }
}

/** The transaction fee is larger than the fee cap. */
export class FeeCapError extends BondError {
  constructor(message: string) {
    super("FeeCapError", message);
  }
}

/** What the network asked us to sign is not the call we meant to make. Nothing was signed. */
export class AuthMismatchError extends BondError {
  constructor(message: string) {
    super("AuthMismatch", `Refusing to sign: ${message}`);
  }
}

/** The key may not do this (for example it is not the bond's maintainer). */
export class NotAllowedError extends BondError {
  constructor(message: string) {
    super("NotAllowed", message);
  }
}

/** The payer cannot cover the deposit: no account, no trustline or too little balance. */
export class FundsError extends BondError {
  constructor(kind: "AccountNotFound" | "InsufficientBalance" | "NoTrustline", message: string) {
    super(kind, message);
  }
}

/** Error codes of Stellar Asset Contracts. They overlap with the bond contract's own codes. */
const TOKEN_ERRORS: Record<number, string> = {
  6: "the account does not exist",
  8: "the amount is negative",
  9: "the allowance is too small",
  10: "the balance is too low (for XLM, the account must also keep its minimum reserve)",
  11: "the account's balance is frozen by the token issuer",
  12: "the balance would overflow",
  13: "the account has no trustline for this token",
};

/** A numbered error raised by another contract (normally the token), not by the bond contract. */
export class TokenError extends BondError {
  constructor(readonly tokenCode: number, readonly contractId: string) {
    super("TokenError", `The token contract ${contractId} refused the transfer: ${TOKEN_ERRORS[tokenCode] ?? `error code ${tokenCode}`}.`);
  }
}

/** Network / RPC level failure. */
export class RpcError extends BondError {
  constructor(message: string, options?: { cause?: unknown }) {
    super("RpcError", message, options);
  }
}

export type TransactionStatus = "REJECTED" | "FAILED" | "EXPIRED" | "UNKNOWN";

/**
 * A signed transaction did not succeed. Only UNKNOWN leaves the outcome open; REJECTED (never accepted),
 * FAILED (included, reverted) and EXPIRED (its time limit passed unseen) can no longer move funds.
 */
export class TransactionError extends BondError {
  constructor(readonly status: TransactionStatus, message: string, readonly hash: string) {
    super("TransactionError", message);
  }
}

/**
 * Extract a contract error code from an RPC/simulation error string such as
 * `HostError: Error(Contract, #6)`. Returns undefined if there is none.
 */
export function extractContractCode(text: string): number | undefined {
  const m = /Error\(Contract,\s*#(\d+)\)/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** Convert any thrown value into a BondError, mapping contract codes. */
export function toBondError(err: unknown): BondError {
  if (err instanceof BondError) return err;
  const text = err instanceof Error ? err.message : String(err);
  const code = extractContractCode(text);
  if (code !== undefined) return new ContractError(code, { cause: err });
  return new RpcError(text, { cause: err });
}
