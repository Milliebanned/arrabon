import type { xdr } from "@stellar/stellar-sdk";
import type { ExpectedTransfer } from "./auth-check.js";
import type { Signer } from "./signer.js";

export interface WriteOutcome {
  dryRun: boolean;
  /** Set once the transaction succeeded. */
  hash?: string;
  ledger?: number;
  maxFeeStroops: bigint;
}

/** What is about to be signed. */
export interface Review {
  contract: string;
  method: string;
  /** Known before signing, so it can be recorded before anything is sent. */
  hash: string;
  maxFeeStroops: bigint;
  dryRun: boolean;
}

export interface WriteOptions {
  dryRun: boolean;
  /** Call this contract instead of the bond contract. Used only to set an account up for a token. */
  contract?: string | undefined;
  /** The only token movement the signer may authorize. */
  transfer?: ExpectedTransfer | undefined;
  /** Runs after simulation and all checks, before signing. Throwing (or rejecting) cancels. */
  onReview?: ((r: Review) => void | Promise<void>) | undefined;
}

export interface NativeAccount {
  /** XLM balance in stroops. */
  balance: bigint;
  /** Part of the balance the network does not let the account spend. */
  reserve: bigint;
}

/**
 * The only boundary between the client and the network. Unit tests use test/rpc-server-double.ts;
 * shipped code uses StellarTransport in chain.ts.
 */
export interface Transport {
  readonly contractId: string;
  readonly passphrase: string;
  /** Simulate a read-only call (on the bond contract unless `contract` is given) and return the decoded value. */
  read(method: string, args: xdr.ScVal[], contract?: string): Promise<unknown>;
  /** XLM balance of an account, or null when the account does not exist. */
  nativeAccount(address: string): Promise<NativeAccount | null>;
  /** Build, simulate, verify, sign, submit and confirm (or stop before signing when dryRun). */
  write(method: string, args: xdr.ScVal[], signer: Signer, opts: WriteOptions): Promise<WriteOutcome>;
}
