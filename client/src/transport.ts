import type { xdr } from "@stellar/stellar-sdk";
import type { Signer } from "./keys.js";

export interface WriteOutcome {
  dryRun: boolean;
  hash?: string;
  ledger?: number;
  minResourceFee?: string;
}

/**
 * The only boundary between the client and the network. Tests use
 * test/fake-transport.ts (a clearly named test double); shipped code uses
 * StellarTransport in chain.ts.
 */
export interface Transport {
  /** Simulate a read-only contract call and return the decoded native value. */
  read(method: string, args: xdr.ScVal[]): Promise<unknown>;
  /** Build, simulate, sign and submit (or only simulate when dryRun) a contract call. */
  write(method: string, args: xdr.ScVal[], signer: Signer, opts: { dryRun: boolean }): Promise<WriteOutcome>;
}
