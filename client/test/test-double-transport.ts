// TEST DOUBLE. Used only by tests; never imported from src/ and never shipped (dist builds src/ only).
import { scValToNative, xdr, Keypair, StrKey } from "@stellar/stellar-sdk";
import { ContractError } from "../src/errors.js";
import type { Signer } from "../src/keys.js";
import type { Transport, WriteOutcome } from "../src/transport.js";

export const TEST_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
export const TEST_TOKEN = StrKey.encodeContract(Buffer.alloc(32, 9));
export const MAINTAINER = Keypair.random().publicKey();
export const PAYER = Keypair.random().publicKey();

export interface RecordedCall {
  kind: "read" | "write";
  method: string;
  args: unknown[];
  dryRun?: boolean;
}

/** In-memory Transport that replays scripted contract responses and records every call. */
export class TestDoubleTransport implements Transport {
  readonly calls: RecordedCall[] = [];
  readonly reads = new Map<string, (args: unknown[]) => unknown>();
  nextHash = "ab".repeat(32);

  onRead(method: string, fn: (args: unknown[]) => unknown): this {
    this.reads.set(method, fn);
    return this;
  }

  async read(method: string, args: xdr.ScVal[]): Promise<unknown> {
    const native = args.map((a) => scValToNative(a));
    this.calls.push({ kind: "read", method, args: native });
    const fn = this.reads.get(method);
    if (!fn) throw new Error(`TestDoubleTransport: no scripted read for ${method}`);
    return fn(native);
  }

  async write(method: string, args: xdr.ScVal[], _signer: Signer, opts: { dryRun: boolean }): Promise<WriteOutcome> {
    this.calls.push({ kind: "write", method, args: args.map((a) => scValToNative(a)), dryRun: opts.dryRun });
    return opts.dryRun ? { dryRun: true, minResourceFee: "12345" } : { dryRun: false, hash: this.nextHash, ledger: 4242 };
  }

  get writes(): RecordedCall[] {
    return this.calls.filter((c) => c.kind === "write");
  }
}

export function repoNative(over: Partial<Record<string, unknown>> = {}) {
  return { maintainer: MAINTAINER, token: TEST_TOKEN, min_amount: 10_000_000n, timeout_secs: 604800n, active: true, ...over };
}

export function bondNative(over: Partial<Record<string, unknown>> = {}) {
  return {
    repo: "acme/widgets", payer: PAYER, maintainer: MAINTAINER, token: TEST_TOKEN,
    amount: 10_000_000n, created_at: 1_700_000_000n, deadline: 1_700_604_800n, status: ["Open"], ...over,
  };
}

export function notFound(code: number): never {
  throw new ContractError(code);
}

/** Signer double: has a public key and records what it was asked to sign; holds no secret. */
export const testSigner = (publicKey = PAYER): Signer => ({ publicKey, sign() {} });
