import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { ClientConfig } from "./config.js";
import { RpcError, TransactionError, extractContractCode, ContractError } from "./errors.js";
import type { Signer } from "./keys.js";
import type { Transport, WriteOutcome } from "./transport.js";

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Real transport backed by a Soroban RPC server. */
export class StellarTransport implements Transport {
  readonly #server: rpc.Server;
  readonly #cfg: ClientConfig;

  constructor(cfg: ClientConfig) {
    this.#cfg = cfg;
    this.#server = new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
  }

  /** Read-only RPC health check. */
  async health(): Promise<string> {
    const h = await this.#server.getHealth();
    return h.status;
  }

  #throwSim(sim: rpc.Api.SimulateTransactionResponse): void {
    if (rpc.Api.isSimulationError(sim)) {
      const code = extractContractCode(sim.error);
      if (code !== undefined) throw new ContractError(code);
      if (/Storage,\s*MissingValue|non-existing contract|contract not found/i.test(sim.error)) {
        throw new RpcError(`No contract found at ${this.#cfg.contractId} on ${this.#cfg.network}. Check BOND_CONTRACT / --contract and the network.`);
      }
      throw new RpcError(`Simulation failed: ${sim.error}`);
    }
  }

  async read(method: string, args: xdr.ScVal[]): Promise<unknown> {
    // Simulation does not need the source account to exist.
    const source = new Account(Keypair.random().publicKey(), "0");
    const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: this.#cfg.passphrase })
      .addOperation(new Contract(this.#cfg.contractId).call(method, ...args))
      .setTimeout(30)
      .build();
    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.#server.simulateTransaction(tx);
    } catch (e) {
      throw new RpcError(`RPC request failed: ${(e as Error).message}`, { cause: e });
    }
    this.#throwSim(sim);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new RpcError("Simulation returned no result.");
    return scValToNative(sim.result.retval);
  }

  async write(method: string, args: xdr.ScVal[], signer: Signer, opts: { dryRun: boolean }): Promise<WriteOutcome> {
    let account: Account;
    try {
      account = await this.#server.getAccount(signer.publicKey);
    } catch (e) {
      throw new RpcError(
        `Cannot load account ${signer.publicKey} (does it exist on testnet and have XLM for fees?): ${(e as Error).message}`,
        { cause: e },
      );
    }
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.#cfg.passphrase })
      .addOperation(new Contract(this.#cfg.contractId).call(method, ...args))
      .setTimeout(60)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.#server.simulateTransaction(tx);
    } catch (e) {
      throw new RpcError(`RPC request failed: ${(e as Error).message}`, { cause: e });
    }
    this.#throwSim(sim);
    if (!rpc.Api.isSimulationSuccess(sim)) throw new RpcError("Simulation did not succeed.");

    if (opts.dryRun) return { dryRun: true, minResourceFee: sim.minResourceFee };

    const assembled = rpc.assembleTransaction(tx, sim).build();
    signer.sign(assembled);
    const sent = await this.#server.sendTransaction(assembled);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
      throw new TransactionError("REJECTED", `Transaction was not accepted by the network (${sent.status}).`, sent.hash);
    }
    const hash = sent.hash;
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const r = await this.#server.getTransaction(hash);
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return { dryRun: false, hash, ledger: r.ledger };
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new TransactionError("FAILED", "Transaction was included in a ledger but failed.", hash);
      }
      await sleep(POLL_INTERVAL_MS);
    }
    throw new TransactionError(
      "TIMEOUT",
      `Transaction ${hash} was submitted but had no final status after ${POLL_TIMEOUT_MS / 1000}s. It may still land; check the explorer before retrying.`,
      hash,
    );
  }
}
