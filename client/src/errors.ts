/** Contract error codes 1-13 (docs/SPEC.md section 2, contracts/bond/src/lib.rs). */
export const CONTRACT_ERRORS = {
  1: { name: "RepoAlreadyRegistered", message: "This repository is already registered by this maintainer address." },
  2: { name: "RepoNotFound", message: "No such repository entry on the contract. Rules are keyed by (repo, maintainer): check the lowercase repo name and the maintainer address." },
  3: { name: "BondAlreadyExists", message: "A bond with this id already exists. Use a fresh nonce for every submission." },
  4: { name: "BondNotFound", message: "No bond with this id exists. Check the repo, GitHub login and nonce; the bond id depends on all three." },
  5: { name: "BondNotOpen", message: "The bond is no longer open (it was already accepted, slashed or timed out)." },
  6: { name: "AmountTooLow", message: "The amount is below the repository's minimum bond." },
  7: { name: "DecisionWindowClosed", message: "The maintainer's decision window has closed. Accept and slash are no longer possible; anyone can claim a timeout refund for the payer." },
  8: { name: "DecisionWindowStillOpen", message: "The decision window is still open, so the timeout refund cannot be claimed yet." },
  9: { name: "InvalidConfig", message: "Invalid configuration: the repo name must be 3-100 characters, min_amount must be positive and timeout must be between 60 seconds and 90 days." },
  10: { name: "RepoInactive", message: "The maintainer has switched this repository off; new bonds are refused." },
  11: { name: "TokenMismatch", message: "The token named in the call is not the token this repository uses." },
  12: { name: "LockupTooLong", message: "The repository's decision window is longer than the maximum lock-up you allowed, so your deposit could be locked longer than you accepted. Raise --max-lockup only if you accept that." },
  13: { name: "UnsupportedToken", message: "The contract did not end up holding exactly the deposit amount (for example a token that takes a transfer fee). This token cannot be used for bonds." },
} as const;

export type ContractErrorCode = keyof typeof CONTRACT_ERRORS;

/** Base class for every error this package throws on purpose. */
export class BondError extends Error {
  readonly kind: string;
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

/** Network / RPC level failure. */
export class RpcError extends BondError {
  constructor(message: string, options?: { cause?: unknown }) {
    super("RpcError", message, options);
  }
}

/** A submitted transaction failed or did not reach a final status. */
export class TransactionError extends BondError {
  readonly hash: string | undefined;
  readonly status: "FAILED" | "TIMEOUT" | "REJECTED";
  constructor(status: "FAILED" | "TIMEOUT" | "REJECTED", message: string, hash?: string) {
    super("TransactionError", message);
    this.status = status;
    this.hash = hash;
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
