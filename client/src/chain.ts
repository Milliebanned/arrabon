import { Account, Contract, Keypair, StrKey, TransactionBuilder, rpc, scValToNative, type Transaction, type xdr } from "@stellar/stellar-sdk";
import { verifyAuth } from "./auth-check.js";
import { formatAmount } from "./amount.js";
import { toHex } from "./bytes.js";
import type { ClientConfig } from "./config.js";
import { INCLUSION_FEE_STROOPS } from "./constants.js";
import { AuthMismatchError, BondError, ConfigError, ContractError, FeeCapError, FundsError, RpcError, TokenError, TransactionError, extractContractCode } from "./errors.js";
import type { SignResult, Signer } from "./signer.js";
import type { NativeAccount, Transport, WriteOptions, WriteOutcome } from "./transport.js";

export interface TransportTiming {
  /** How long a signed transaction stays valid. Leaves time for a wallet prompt. */
  txTimeoutSecs: number;
  pollIntervalMs: number;
  /** Re-send the same signed transaction this often until it is seen (safe: it is one transaction). */
  resendIntervalMs: number;
  /** How long to wait for one answer from the server. */
  requestTimeoutMs: number;
  /** Ask a question again when it has gone this long without an answer. */
  askAgainMs: number;
  /** After the time limit, how long to wait for the server to confirm that it passed. */
  graceMs: number;
}

const DEFAULT_TIMING: TransportTiming = { txTimeoutSecs: 120, pollIntervalMs: 1500, resendIntervalMs: 10_000, requestTimeoutMs: 20_000, askAgainMs: 4_000, graceMs: 30_000 };
const HALF_XLM = 5_000_000n;
const MAX_ASKS = 3;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The server answered: there is no such account. */
const isNotFound = (e: unknown) => /not found/i.test(text(e));

/** Turn a failed simulation into a typed error, attributing the code to the contract that raised it. */
export function simulationError(sim: { error: string; events?: xdr.DiagnosticEvent[] }, bondContract: string, called = bondContract): BondError {
  const code = extractContractCode(sim.error);
  if (code !== undefined) {
    // Token contracts use the same small numbers as the bond contract, so look up who raised it first.
    for (const { event } of sim.events ?? []) {
      const [name, err] = event.body.value.topics;
      if (event.contractId === null || name?.type !== "scvSymbol" || String(scValToNative(name)) !== "error") continue;
      if (err?.type !== "scvError" || err.error.type !== "sceContract" || err.error.contractCode !== code) continue;
      const source = StrKey.encodeContract(event.contractId.value);
      return source === bondContract ? new ContractError(code) : new TokenError(code, source);
    }
    return called === bondContract ? new ContractError(code) : new TokenError(code, called);
  }
  if (/Storage,\s*MissingValue|non-existing contract|contract not found/i.test(sim.error)) {
    return new RpcError(`No contract found at ${called} on testnet. Check the contract id.`);
  }
  return new RpcError(`Simulation failed: ${sim.error.split("\n")[0]!.slice(0, 300)}`);
}

/** Real transport backed by a Soroban RPC server. Works in Node and in browsers. */
export class StellarTransport implements Transport {
  readonly #server: rpc.Server;
  readonly #cfg: ClientConfig;
  readonly #timing: TransportTiming;

  constructor(cfg: ClientConfig, timing: Partial<TransportTiming> = {}) {
    this.#cfg = cfg;
    this.#timing = { ...DEFAULT_TIMING, ...timing };
    this.#server = new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
  }

  /** A server that accepts a request and never answers must not leave anybody waiting without a word. */
  async #answer<T>(request: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the Stellar server did not answer within ${this.#timing.requestTimeoutMs / 1000} seconds`)), this.#timing.requestTimeoutMs);
    });
    try {
      return await Promise.race([request, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Ask the server something that changes nothing. One lost request is common and says little about the server, so ask
   * up to three times and take the first answer. Earlier requests keep running: a slow answer is still an answer.
   */
  #ask<T>(question: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = new Promise<T>((resolve, reject) => {
      let asked = 0;
      let failed = 0;
      const next = () => {
        clearTimeout(timer);
        if (asked === MAX_ASKS) return;
        asked++;
        timer = setTimeout(next, this.#timing.askAgainMs);
        question().then(resolve, (e: unknown) => {
          failed++;
          if (isNotFound(e) || failed === MAX_ASKS) return reject(e);
          if (failed === asked) {
            // Nothing else is on its way, so do not wait the full time.
            clearTimeout(timer);
            timer = setTimeout(next, Math.min(500, this.#timing.askAgainMs));
          }
        });
      };
      next();
    });
    return this.#answer(first).finally(() => clearTimeout(timer));
  }

  get contractId(): string {
    return this.#cfg.contractId;
  }
  get passphrase(): string {
    return this.#cfg.passphrase;
  }

  async #simulate(tx: Transaction, called: string): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.#ask(() => this.#server.simulateTransaction(tx));
    } catch (e) {
      throw new RpcError(`Could not get an answer from Stellar: ${text(e)}. Please try again.`, { cause: e });
    }
    if (rpc.Api.isSimulationError(sim)) throw simulationError(sim, this.#cfg.contractId, called);
    if (rpc.Api.isSimulationRestore(sim)) throw new RpcError("The contract data has expired from storage and must be restored before this call can work.");
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new RpcError("Simulation returned no result.");
    return sim;
  }

  #build(source: Account, contractId: string, method: string, args: xdr.ScVal[]): Transaction {
    return new TransactionBuilder(source, { fee: INCLUSION_FEE_STROOPS, networkPassphrase: this.#cfg.passphrase })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(this.#timing.txTimeoutSecs)
      .build();
  }

  async read(method: string, args: xdr.ScVal[], contract = this.#cfg.contractId): Promise<unknown> {
    // Simulation does not need the source account to exist.
    const tx = this.#build(new Account(Keypair.random().publicKey(), "0"), contract, method, args);
    return scValToNative((await this.#simulate(tx, contract)).result!.retval);
  }

  async nativeAccount(address: string): Promise<NativeAccount | null> {
    try {
      const a = await this.#ask(() => this.#server.getAccountEntry(address));
      return { balance: a.balance, reserve: BigInt(2 + a.numSubEntries) * HALF_XLM };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw new RpcError(`Cannot read account ${address}: ${text(e)}`, { cause: e });
    }
  }

  async write(method: string, args: xdr.ScVal[], signer: Signer, opts: WriteOptions): Promise<WriteOutcome> {
    const contract = opts.contract ?? this.#cfg.contractId;
    let account: Account;
    try {
      account = await this.#ask(() => this.#server.getAccount(signer.publicKey));
    } catch (e) {
      if (isNotFound(e)) throw new FundsError("AccountNotFound", `Account ${signer.publicKey} does not exist on testnet yet. Fund it with Friendbot ("arrabon setup" does this).`);
      throw new RpcError(`Cannot load account ${signer.publicKey}: ${text(e)}`, { cause: e });
    }
    const draft = this.#build(account, contract, method, args);
    const sim = await this.#simulate(draft, contract);

    // The simulation comes from outside. Check everything it adds before it can be signed.
    verifyAuth(sim.result!.auth, { contract, method, args, transfer: opts.transfer });
    const tx = rpc.assembleTransaction(draft, sim).build();
    const maxFeeStroops = BigInt(tx.fee);
    if (maxFeeStroops > this.#cfg.maxFeeStroops) {
      throw new FeeCapError(`Refusing to sign: the network fee could be up to ${formatAmount(maxFeeStroops)} XLM, above the fee cap of ${formatAmount(this.#cfg.maxFeeStroops)} XLM (set --max-fee or BOND_MAX_FEE to change it).`);
    }

    const hash = toHex(tx.hash());
    await opts.onReview?.({ contract, method, hash, maxFeeStroops, dryRun: opts.dryRun });
    if (opts.dryRun) return { dryRun: true, maxFeeStroops };

    const signed = await this.#sign(tx, hash, signer);
    const ledger = await this.#submit(signed, hash);
    return { dryRun: false, hash, ledger, maxFeeStroops };
  }

  /** Ask for a signature and check that the very same transaction came back, signed by the right account. */
  async #sign(tx: Transaction, hash: string, signer: Signer): Promise<Transaction> {
    const networkPassphrase = this.#cfg.passphrase;
    let res: SignResult;
    try {
      res = await signer.signTransaction(tx.toXDR(), { networkPassphrase, address: signer.publicKey });
    } catch (e) {
      throw e instanceof BondError ? e : new ConfigError(`The wallet did not sign: ${text(e)}`);
    }
    if (typeof res !== "string" && res.error) {
      const m = (res.error as { message?: unknown }).message;
      throw new ConfigError(`The wallet did not sign: ${typeof m === "string" ? m : String(res.error)}`);
    }
    const signed = TransactionBuilder.fromXDR(typeof res === "string" ? res : res.signedTxXdr, networkPassphrase) as Transaction;
    const digest = signed.hash();
    if (toHex(digest) !== hash) throw new AuthMismatchError("the signer returned a different transaction from the one it was given.");
    const key = Keypair.fromPublicKey(signer.publicKey);
    if (!signed.signatures.some((s) => key.verify(digest, s.signature))) {
      throw new ConfigError(`The transaction was not signed by ${signer.publicKey}. Is the wallet set to that account?`);
    }
    return signed;
  }

  /**
   * Send and wait for a definite outcome. A network error proves nothing about the transaction, so it never ends the
   * wait: we stop only on success, failure, an outright refusal, or once the ledger is past the time limit.
   */
  async #submit(tx: Transaction, hash: string): Promise<number> {
    const maxTime = Number(tx.timeBounds!.maxTime);
    let mayBeQueued = false;
    let lastError = "";
    let lastSend = 0;

    const send = async () => {
      lastSend = Date.now();
      let sent: rpc.Api.SendTransactionResponse;
      try {
        sent = await this.#answer(this.#server.sendTransaction(tx));
      } catch (e) {
        mayBeQueued = true; // it may have arrived before the connection broke
        lastError = text(e);
        return;
      }
      if (sent.status === "PENDING" || sent.status === "DUPLICATE") mayBeQueued = true;
      // If an earlier send may have worked, an error here can simply mean that it did (txBadSeq), so keep looking.
      if (sent.status === "ERROR" && !mayBeQueued) {
        const why = sent.errorResult?.result.type ?? "no reason given";
        throw new TransactionError("REJECTED", `The network refused the transaction (${why}). Nothing was charged.`, hash);
      }
    };

    await send();
    for (;;) {
      try {
        const r = await this.#answer(this.#server.getTransaction(hash));
        if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return r.ledger;
        if (r.status === rpc.Api.GetTransactionStatus.FAILED) {
          throw new TransactionError("FAILED", `The transaction was included but failed (${r.resultXdr?.result.type ?? "unknown reason"}); only the fee was charged.`, hash);
        }
        if (Number(r.latestLedgerCloseTime) > maxTime) {
          throw new TransactionError("EXPIRED", "The transaction was not included before its time limit and can no longer take effect. Nothing was charged.", hash);
        }
      } catch (e) {
        if (e instanceof TransactionError) throw e;
        lastError = text(e);
      }
      if (Date.now() > maxTime * 1000 + this.#timing.graceMs) {
        throw new TransactionError("UNKNOWN", `The transaction was sent but its outcome could not be read${lastError ? ` (last error: ${lastError.slice(0, 200)})` : ""}. It may have succeeded.`, hash);
      }
      await sleep(this.#timing.pollIntervalMs);
      if (Date.now() - lastSend >= (mayBeQueued ? this.#timing.resendIntervalMs : this.#timing.pollIntervalMs) && Date.now() < maxTime * 1000) await send();
    }
  }
}
