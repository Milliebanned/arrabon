// TEST DOUBLE. A small Soroban JSON-RPC server on localhost, so tests run the real StellarTransport end to end:
// simulate, verify, assemble, sign, send, poll. Never imported from src/ and never shipped.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Address, Asset, Keypair, Networks, SorobanDataBuilder, StrKey, TransactionBuilder, nativeToScVal, scValToNative, xdr, type Transaction } from "@stellar/stellar-sdk";
import { expectedAuth } from "../src/auth-check.js";
import { createBondClient, signerFromSecret, type BondClient } from "../src/index.js";

export const BOND_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
export const XLM = Asset.native().contractId(Networks.TESTNET);
export const CLASSIC_TOKEN = StrKey.encodeContract(Buffer.alloc(32, 9));

const native = (v: string | bigint | number, type: "string" | "i128" | "u64" | "u32") => nativeToScVal(v, { type });
const address = (a: string) => new Address(a).toScVal();
const struct = (o: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k]! })));

interface StoredBond { repo: string; payer: string; maintainer: string; token: string; amount: bigint; deadline: bigint; status: string }

export type Fault = "ok" | "drop" | "http500";

export class RpcServerDouble {
  readonly payer = Keypair.random(); // throwaway; exists only in this process
  maintainer = Keypair.random().publicKey();
  readonly attacker = Keypair.random().publicKey();

  token = XLM;
  minAmount = 100_000_000n;
  payerBalance: bigint | null = 100_000_000_000n;
  tokenBalance = 100_000_000_000n;
  resourceFee = "284414";
  /** True while the repo has not been registered. */
  noRepo = false;
  bonds = new Map<string, StoredBond>();
  /** Extra struct fields a future contract might return. */
  extraFields = false;

  /** What sendTransaction does: the answer, and whether the transaction lands anyway. */
  send: (n: number) => { answer: Fault | "TRY_AGAIN_LATER" | "ERROR"; lands: boolean } = () => ({ answer: "ok", lands: true });
  poll: (n: number) => Fault = () => "ok";
  /** Ledger close time reported while a transaction is not found. */
  closeTime = () => Math.floor(Date.now() / 1000);
  /** Included, but reverted. */
  includedStatus: "SUCCESS" | "FAILED" = "SUCCESS";
  /** Rewrite the auth entries a simulation returns. */
  tamperAuth: (auth: xdr.SorobanAuthorizationEntry[], call: { method: string; args: xdr.ScVal[] }) => xdr.SorobanAuthorizationEntry[] = (a) => a;
  /** Fail the simulation of post_bond with this code, raised by this contract. */
  simError: { code: number; by: string } | undefined;

  /** Accept connections but never answer. */
  silent = false;
  /** Every request that arrived, and what to do with each one (1 is the first): answer, never answer, or break. */
  requests = 0;
  lose: (n: number, method: string) => Fault | "never" = () => "ok";

  readonly sent: Transaction[] = [];
  readonly landed = new Set<string>();
  sends = 0;
  polls = 0;

  #http = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      if (this.silent) return;
      const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: Record<string, any> };
      const lost = this.lose(++this.requests, method);
      if (lost === "never") return;
      if (lost !== "ok") return lost === "drop" ? req.socket.destroy() : res.writeHead(500).end("busy");
      const reply = (result: unknown) => res.setHeader("content-type", "application/json").end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      const fault = (f: Fault) => (f === "drop" ? req.socket.destroy() : res.writeHead(500).end("busy"));
      if (method === "getLedgerEntries") return reply(this.#account(params));
      if (method === "simulateTransaction") return reply(this.#simulate(params["transaction"]));
      if (method === "sendTransaction") {
        const tx = TransactionBuilder.fromXDR(params["transaction"], Networks.TESTNET) as Transaction;
        const hash = Buffer.from(tx.hash()).toString("hex");
        const { answer, lands } = this.send(++this.sends);
        this.sent.push(tx);
        if (lands && !this.landed.has(hash)) this.#apply(tx, hash);
        if (answer === "drop" || answer === "http500") return fault(answer);
        return reply({ hash, status: answer === "ok" ? "PENDING" : answer, latestLedger: 10, latestLedgerCloseTime: String(this.closeTime()) });
      }
      if (method === "getTransaction") {
        const f = this.poll(++this.polls);
        if (f !== "ok") return fault(f);
        const found = this.landed.has(params["hash"]);
        // Only the fields the client needs; real SUCCESS parsing is covered by read-only checks against testnet.
        return reply({ status: "NOT_FOUND", txHash: params["hash"], latestLedger: 10, latestLedgerCloseTime: String(this.closeTime()), oldestLedger: 1, oldestLedgerCloseTime: "0", ...(found ? this.#included() : {}) });
      }
      res.writeHead(404).end();
    });
  });

  #included() {
    const ok = this.includedStatus === "SUCCESS";
    const result = new xdr.TransactionResult({
      feeCharged: 100n,
      result: ok ? xdr.TransactionResultResult.txSuccess([]) : xdr.TransactionResultResult.txFailed([]),
      ext: xdr.TransactionResultExt.v0(),
    });
    const meta = xdr.TransactionMeta.v3(new xdr.TransactionMetaV3({ ext: xdr.ExtensionPoint.v0(), txChangesBefore: [], operations: [], txChangesAfter: [], sorobanMeta: null }));
    return { status: this.includedStatus, ledger: 9, createdAt: "1", applicationOrder: 1, feeBump: false, envelopeXdr: this.sent.at(-1)!.toXDR(), resultXdr: result.toXDR("base64"), resultMetaXdr: meta.toXDR("base64") };
  }

  #account(params: Record<string, any>) {
    if (this.payerBalance === null) return { latestLedger: 10, entries: [] };
    const entry = xdr.LedgerEntryData.account(
      new xdr.AccountEntry({ accountId: this.payer.xdrPublicKey(), balance: this.payerBalance, seqNum: 5n, numSubEntries: 0, inflationDest: null, flags: 0, homeDomain: "", thresholds: new Uint8Array([1, 0, 0, 0]), signers: [], ext: xdr.AccountEntryExt.v0() }),
    );
    return { latestLedger: 10, entries: [{ key: (params["keys"] as string[])[0], xdr: entry.toXDR("base64"), lastModifiedLedgerSeq: 1 }] };
  }

  #call(tx: Transaction) {
    const op = tx.operations[0] as unknown as { func: { invokeContract: xdr.InvokeContractArgs } };
    const c = op.func.invokeContract;
    return { contract: Address.fromScAddress(c.contractAddress).toString(), method: c.functionName.toString(), args: c.args };
  }

  /** The most recently sent call: function name, argument types and values. */
  lastCall() {
    return this.callOf(this.sent.at(-1)!);
  }
  callOf(tx: Transaction) {
    const { method, args } = this.#call(tx);
    return { method, types: args.map((a) => a.type), values: args.map((a) => scValToNative(a) as unknown) };
  }

  #apply(tx: Transaction, hash: string) {
    this.landed.add(hash);
    const { method, args } = this.#call(tx);
    if (method !== "post_bond" || this.includedStatus === "FAILED") return;
    const [id, repo, maintainer, token, payer, amount] = args.map((a) => scValToNative(a)) as [Uint8Array, string, string, string, string, bigint];
    this.bonds.set(Buffer.from(id).toString("hex"), { repo, maintainer, token, payer, amount, deadline: 1_900_000_000n, status: "Open" });
  }

  #failure(code: number, by: string) {
    const event = new xdr.DiagnosticEvent({
      inSuccessfulContractCall: false,
      event: new xdr.ContractEvent({
        ext: xdr.ExtensionPoint.v0(), contractId: new Address(by).toScAddress().value as xdr.ContractId, type: xdr.ContractEventType.diagnostic,
        body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics: [xdr.ScVal.scvSymbol("error"), xdr.ScVal.scvError(xdr.ScError.sceContract(code))], data: xdr.ScVal.scvVoid() })),
      }),
    });
    return { latestLedger: 10, error: `HostError: Error(Contract, #${code})`, events: [event.toXDR("base64")] };
  }

  #simulate(txXdr: string) {
    const { contract, method, args } = this.#call(TransactionBuilder.fromXDR(txXdr, Networks.TESTNET) as Transaction);
    const data = new SorobanDataBuilder().setResourceFee(this.resourceFee).build().toXDR("base64");
    const ok = (retval: xdr.ScVal, auth: xdr.SorobanAuthorizationEntry[] = []) => ({
      latestLedger: 10, minResourceFee: this.resourceFee, transactionData: data, events: [], results: [{ auth: auth.map((a) => a.toXDR("base64")), xdr: retval.toXDR("base64") }],
    });
    const extra: Record<string, xdr.ScVal> = this.extraFields ? { zz_future: xdr.ScVal.scvBool(true) } : {};

    if (method === "balance") return this.simError?.by === contract ? this.#failure(this.simError.code, contract) : ok(native(this.tokenBalance, "i128"));
    if (method === "get_repo") {
      if (this.noRepo) return this.#failure(2, contract);
      return ok(struct({ maintainer: address(this.maintainer), token: address(this.token), min_amount: native(this.minAmount, "i128"), timeout_secs: native(259_200n, "u64"), active: xdr.ScVal.scvBool(true), ...extra }));
    }
    if (method === "get_record") return ok(struct({ posted: native(4, "u32"), accepted: native(1, "u32"), slashed: native(2, "u32"), timed_out: native(1, "u32"), ...extra }));
    if (method === "get_bond") {
      const b = this.bonds.get(Buffer.from(scValToNative(args[0]!) as Uint8Array).toString("hex"));
      if (!b) return this.#failure(4, contract);
      return ok(struct({ repo: native(b.repo, "string"), payer: address(b.payer), maintainer: address(b.maintainer), token: address(b.token), amount: native(b.amount, "i128"), created_at: native(1n, "u64"), deadline: native(b.deadline, "u64"), status: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(b.status)]), ...extra }));
    }
    if (method === "post_bond") {
      if (this.simError) return this.#failure(this.simError.code, this.simError.by);
      if (this.bonds.has(Buffer.from(scValToNative(args[0]!) as Uint8Array).toString("hex"))) return this.#failure(3, contract);
    }
    const transfer = method === "post_bond" ? { token: scValToNative(args[3]!) as string, from: scValToNative(args[4]!) as string, to: contract, amount: scValToNative(args[5]!) as bigint } : undefined;
    return ok(xdr.ScVal.scvVoid(), this.tamperAuth(expectedAuth({ contract, method, args, transfer }), { method, args }));
  }

  url = "";
  async start(): Promise<this> {
    await new Promise<void>((r) => this.#http.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.#http.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.#http.closeAllConnections();
    this.#http.close();
  }

  client(timing: Record<string, number> = {}, over: Record<string, string> = {}): BondClient {
    return createBondClient({ contract: BOND_CONTRACT, rpcUrl: this.url, timing: { txTimeoutSecs: 60, pollIntervalMs: 5, resendIntervalMs: 20, graceMs: 0, ...timing }, ...over });
  }
  signer() {
    return signerFromSecret(this.payer.secret());
  }
  repoFile(over: Record<string, unknown> = {}) {
    return { version: 1, network: "testnet", contract: BOND_CONTRACT, repo: "acme/widgets", maintainer: this.maintainer, token: this.token, ...over };
  }
}

/** fetch double for raw.githubusercontent.com; records the URLs asked for. */
export function githubDouble(files: Record<string, unknown>) {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(url);
    const repo = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/HEAD\/\.github\/arrabon\.json$/.exec(url)?.[1];
    const file = repo === undefined ? undefined : files[repo];
    return file === undefined ? new Response("404", { status: 404 }) : new Response(typeof file === "string" ? file : JSON.stringify(file));
  };
  return { fetch: fetchImpl, urls };
}
