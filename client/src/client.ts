import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { enforceCap, formatAmount } from "./amount.js";
import type { ExpectedTransfer } from "./auth-check.js";
import { BondError, ContractError, FundsError, NotAllowedError, TokenError, TransactionError, ValidationError, toBondError, type Recovery } from "./errors.js";
import { txExplorerUrl } from "./explorer.js";
import { bondIdToBytes, canonicalRepo, deriveBondId, newNonce, validateBondId, validateLogin, validateNonce } from "./id.js";
import { formatMarker } from "./marker.js";
import type { Signer } from "./signer.js";
import { describeAmount, nativeTokenId, tokenSymbol } from "./tokens.js";
import type { NativeAccount, Review, Transport } from "./transport.js";
import { STATUS_LABELS, type Bond, type BondStatus, type RepoConfig, type RepoRecord, type TxResult } from "./types.js";

const str = (v: string) => nativeToScVal(v, { type: "string" });
const addr = (v: string) => new Address(v).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const u64 = (v: bigint) => nativeToScVal(v, { type: "u64" });
const bool = (v: boolean) => xdr.ScVal.scvBool(v);
const bytes32 = (idHex: string) => xdr.ScVal.scvBytes(bondIdToBytes(idHex));

function field<T>(o: Record<string, unknown>, name: string): T {
  if (!(name in o)) throw new BondError("DecodeError", `Contract response is missing field "${name}".`);
  return o[name] as T;
}

function asRecord(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null) throw new BondError("DecodeError", `Unexpected ${what} response from contract.`);
  return v as Record<string, unknown>;
}

function decodeStatus(v: unknown): BondStatus {
  const name = Array.isArray(v) ? v[0] : v;
  if (name === "Open" || name === "Accepted" || name === "Slashed" || name === "TimedOut") return name;
  throw new BondError("DecodeError", `Unknown bond status ${JSON.stringify(name)}.`);
}

/** Picks the fields it knows, so a newer contract may add fields without breaking this client. */
export function decodeRepoConfig(raw: unknown): RepoConfig {
  const o = asRecord(raw, "repo");
  return {
    maintainer: String(field(o, "maintainer")),
    token: String(field(o, "token")),
    minAmount: BigInt(field<bigint>(o, "min_amount")),
    timeoutSecs: BigInt(field<bigint>(o, "timeout_secs")),
    active: Boolean(field(o, "active")),
  };
}

export function decodeRepoRecord(raw: unknown): RepoRecord {
  const o = asRecord(raw, "record");
  return { posted: Number(field(o, "posted")), accepted: Number(field(o, "accepted")), slashed: Number(field(o, "slashed")), timedOut: Number(field(o, "timed_out")) };
}

export function decodeBond(raw: unknown): Bond {
  const o = asRecord(raw, "bond");
  return {
    repo: String(field(o, "repo")),
    payer: String(field(o, "payer")),
    maintainer: String(field(o, "maintainer")),
    token: String(field(o, "token")),
    amount: BigInt(field<bigint>(o, "amount")),
    createdAt: BigInt(field<bigint>(o, "created_at")),
    deadline: BigInt(field<bigint>(o, "deadline")),
    status: decodeStatus(field(o, "status")),
  };
}

export interface WriteCallOptions {
  /** Simulate and check everything, sign nothing. */
  dryRun?: boolean | undefined;
  /** Runs right before signing. Throwing (or rejecting) cancels. */
  onReview?: ((r: Review) => void | Promise<void>) | undefined;
}

export interface PreparedBond extends Review {
  repo: string;
  githubLogin: string;
  nonce: string;
  marker: string;
  bondId: string;
  payer: string;
  maintainer: string;
  token: string;
  amount: bigint;
  windowSecs: bigint;
  maxTimeoutSecs: bigint;
}

export interface PostBondOptions {
  repo: string;
  /** The maintainer address the repo's rules are registered under. Take it from loadRepoPolicy, not from issue text. */
  maintainer: string;
  /** If set, refuse unless the repo's on-chain token equals this. */
  expectedToken?: string | undefined;
  /** Longest lock-up (seconds) the payer accepts. Defaults to the window just read from the contract. */
  maxLockupSecs?: bigint | undefined;
  githubLogin: string;
  /** Smallest units. Defaults to the repo's min_amount. */
  amount?: bigint | undefined;
  /**
   * Generated when omitted. Passing the nonce of an earlier attempt makes a retry safe: if this account already paid
   * for that bond, it is returned with `alreadyPosted: true` and nothing is signed. If somebody else took the id,
   * a fresh nonce is used instead, so always read the nonce from the result.
   */
  nonce?: string | undefined;
  /** Spending cap in smallest units. When set, amounts above it are refused. */
  cap?: bigint | undefined;
  dryRun?: boolean | undefined;
  /** Runs after every check and right before signing, with everything needed to recover later. Throwing (or rejecting) cancels. */
  onPrepared?: ((p: PreparedBond) => void | Promise<void>) | undefined;
}

export interface PostBondResult extends TxResult {
  repo: string;
  githubLogin: string;
  nonce: string;
  bondId: string;
  /** The exact line to paste into the issue or pull request. */
  marker: string;
  amount: bigint;
  maintainer: string;
  token: string;
  payer: string;
  /** True when this nonce's bond was already ours, so nothing (more) was locked. */
  alreadyPosted: boolean;
  /** On-chain status of an already posted bond. */
  status?: BondStatus;
}

/** Fresh nonces to try when somebody else already holds the bond id. */
const MAX_NONCE_ATTEMPTS = 3;

export interface BondCheck {
  bondId: string;
  found: boolean;
  label: string;
  /** True when the bond exists, matches the repo/maintainer and covers the repo minimum (SPEC section 6, steps 2-4). */
  valid: boolean;
  problems: string[];
  bond?: Bond;
  repoConfig?: RepoConfig;
}

export class BondClient {
  constructor(private readonly transport: Transport) {}

  /** The bond contract this client trusts. */
  get contractId(): string {
    return this.transport.contractId;
  }
  get passphrase(): string {
    return this.transport.passphrase;
  }

  // ---- reads ----------------------------------------------------------------

  /** Rules are keyed by (repo, maintainer). The repo is lowercased before the call. */
  async getRepo(repo: string, maintainer: string): Promise<RepoConfig> {
    return decodeRepoConfig(await this.transport.read("get_repo", [str(canonicalRepo(repo)), addr(maintainer)]));
  }

  /** The maintainer's track record for this repo; all zero if no bond was ever posted. */
  async getRecord(repo: string, maintainer: string): Promise<RepoRecord> {
    return decodeRepoRecord(await this.transport.read("get_record", [str(canonicalRepo(repo)), addr(maintainer)]));
  }

  /** XLM balance and reserve of an account, or null if it does not exist. */
  nativeAccount(address: string): Promise<NativeAccount | null> {
    return this.transport.nativeAccount(address);
  }

  /** How much of a token an account holds, or null if it is not set up to hold that token yet. */
  async tokenBalance(address: string, token: string): Promise<bigint | null> {
    try {
      return BigInt((await this.transport.read("balance", [addr(address)], token)) as bigint);
    } catch (e) {
      const err = toBondError(e);
      if (err instanceof TokenError && err.contractId === token && err.tokenCode === 13) return null;
      throw err;
    }
  }

  async getBond(bondId: string): Promise<Bond> {
    return decodeBond(await this.transport.read("get_bond", [bytes32(bondId)]));
  }

  /** Look up a bond by repo, login and nonce and evaluate SPEC section 6 steps 2-4. (Nonce-reuse detection needs GitHub and is not done here.) */
  async checkBond(repo: string, githubLogin: string, nonce: string, expectedMaintainer?: string): Promise<BondCheck> {
    repo = canonicalRepo(repo);
    const bondId = deriveBondId(repo, githubLogin, nonce);
    let bond: Bond;
    try {
      bond = await this.getBond(bondId);
    } catch (e) {
      if (e instanceof ContractError && e.code === 4) {
        return { bondId, found: false, label: STATUS_LABELS.None, valid: false, problems: ["No bond exists for this repo, login and nonce."] };
      }
      throw e;
    }
    const problems: string[] = [];
    let repoConfig: RepoConfig | undefined;
    try {
      repoConfig = await this.getRepo(repo, bond.maintainer);
    } catch (e) {
      if (e instanceof ContractError && e.code === 2) problems.push("The repository is not registered on the contract.");
      else throw e;
    }
    if (expectedMaintainer !== undefined && bond.maintainer !== expectedMaintainer) problems.push(`Bond maintainer ${bond.maintainer} is not the expected maintainer ${expectedMaintainer}.`);
    if (bond.repo !== repo) problems.push(`Bond is for repo "${bond.repo}", not "${repo}".`);
    // The amount is not compared with today's minimum: the contract checked it when the bond was posted (SPEC section 6).
    return {
      bondId,
      found: true,
      label: STATUS_LABELS[bond.status],
      valid: problems.length === 0,
      problems,
      bond,
      ...(repoConfig ? { repoConfig } : {}),
    };
  }

  // ---- writes ---------------------------------------------------------------

  async registerRepo(signer: Signer, p: { repo: string; token: string; minAmount: bigint; timeoutSecs: bigint }, opts: WriteCallOptions = {}): Promise<TxResult> {
    return this.#write("register_repo", [str(canonicalRepo(p.repo)), addr(signer.publicKey), addr(p.token), i128(p.minAmount), u64(p.timeoutSecs)], signer, opts);
  }

  /** Let the signer's account hold a token such as USDC (a "trustline"). Moves no money. Stellar sets 0.5 XLM aside while it exists. */
  async trustToken(signer: Signer, token: string, opts: WriteCallOptions = {}): Promise<TxResult> {
    return this.#write("trust", [addr(signer.publicKey)], signer, opts, undefined, token);
  }

  async updateRepo(signer: Signer, p: { repo: string; minAmount: bigint; timeoutSecs: bigint; active: boolean }, opts: WriteCallOptions = {}): Promise<TxResult> {
    return this.#write("update_repo", [str(canonicalRepo(p.repo)), addr(signer.publicKey), i128(p.minAmount), u64(p.timeoutSecs), bool(p.active)], signer, opts);
  }

  /**
   * Lock a deposit. Reads the rules for (repo, maintainer), then signs post_bond naming the token and the
   * longest lock-up it just read, so the signature pins what the payer saw.
   * Any error after a nonce exists carries `recovery`.
   */
  async postBond(signer: Signer, o: PostBondOptions): Promise<PostBondResult> {
    const repo = canonicalRepo(o.repo);
    validateLogin(o.githubLogin);
    let nonce = o.nonce !== undefined ? validateNonce(o.nonce) : newNonce();
    let mayExist = o.nonce !== undefined;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#postWithNonce(signer, o, repo, nonce, mayExist);
      } catch (e) {
        // Ids are first come, first served and anyone can take one. Nothing was signed for this id, so just use another.
        if (!(e instanceof ContractError && e.code === 3) || attempt >= MAX_NONCE_ATTEMPTS) throw e;
        nonce = newNonce();
        mayExist = false;
      }
    }
  }

  async #postWithNonce(signer: Signer, o: PostBondOptions, repo: string, nonce: string, mayExist: boolean): Promise<PostBondResult> {
    const payer = signer.publicKey;
    const bondId = deriveBondId(repo, o.githubLogin, nonce);
    const marker = formatMarker(nonce);
    const base = { repo, githubLogin: o.githubLogin, nonce, bondId, marker, payer, dryRun: o.dryRun ?? false };
    const existing = async (): Promise<PostBondResult | undefined> => {
      const bond = await this.#findBond(bondId);
      if (!bond) return undefined;
      if (bond.payer !== payer || bond.repo !== repo || bond.maintainer !== o.maintainer) throw new ContractError(3);
      return { ...base, contract: this.contractId, maxFeeStroops: 0n, amount: bond.amount, maintainer: bond.maintainer, token: bond.token, alreadyPosted: true, status: bond.status };
    };

    if (mayExist) {
      const found = await existing();
      if (found) return found;
    }

    const rules = await this.getRepo(repo, o.maintainer);
    const { token, timeoutSecs: windowSecs } = rules;
    if (!rules.active) throw new ContractError(10);
    if (o.expectedToken !== undefined && o.expectedToken !== token) throw new ContractError(11);
    const maxTimeoutSecs = o.maxLockupSecs ?? windowSecs;
    if (windowSecs > maxTimeoutSecs) throw new ContractError(12);
    const amount = o.amount ?? rules.minAmount;
    if (amount <= 0n) throw new ValidationError("Amount must be greater than zero.");
    if (amount < rules.minAmount) throw new ContractError(6);
    if (o.cap !== undefined) enforceCap(amount, o.cap);
    await this.#requireFunds(payer, token, amount, 0n);

    let hash: string | undefined;
    try {
      const tx = await this.#write(
        "post_bond",
        [bytes32(bondId), str(repo), addr(o.maintainer), addr(token), addr(payer), i128(amount), u64(maxTimeoutSecs)],
        signer,
        {
          dryRun: base.dryRun,
          onReview: async (r) => {
            await this.#requireFunds(payer, token, amount, r.maxFeeStroops);
            await o.onPrepared?.({ ...base, ...r, maintainer: o.maintainer, token, amount, windowSecs, maxTimeoutSecs });
            hash = r.hash;
          },
        },
        { token, from: payer, to: this.contractId, amount },
      );
      return { ...base, ...tx, amount, maintainer: o.maintainer, token, alreadyPosted: false };
    } catch (e) {
      let err = this.#fundsFromToken(toBondError(e), payer, token, amount);
      let idTaken = false;
      const included = err instanceof TransactionError && err.status === "FAILED";
      if (included || (err instanceof ContractError && err.code === 3)) {
        // Either our own earlier attempt won the race (then we are done) or somebody else took the id.
        try {
          const found = await existing();
          if (found) return found;
        } catch (e2) {
          idTaken = e2 instanceof ContractError && e2.code === 3;
          if (idTaken && !included) err = e2 as BondError;
        }
      }
      if (!base.dryRun) err.recovery = recoveryFor(err, { nonce, marker, bondId }, hash, idTaken);
      throw err;
    }
  }

  async accept(signer: Signer, bondId: string, opts: WriteCallOptions = {}): Promise<TxResult> {
    await this.#requireMaintainer(signer, bondId);
    return this.#write("accept", [bytes32(bondId)], signer, opts);
  }

  /** Cannot be undone: the deposit stays locked in the contract for good and nobody receives it. */
  async slash(signer: Signer, bondId: string, opts: WriteCallOptions = {}): Promise<TxResult> {
    await this.#requireMaintainer(signer, bondId);
    return this.#write("slash", [bytes32(bondId)], signer, opts);
  }

  /** Anyone may call this once the deadline has passed. The signer only pays the fee. */
  async claimTimeout(signer: Signer, bondId: string, opts: WriteCallOptions = {}): Promise<TxResult> {
    return this.#write("claim_timeout", [bytes32(bondId)], signer, opts);
  }

  async bumpBond(signer: Signer, bondId: string, opts: WriteCallOptions = {}): Promise<TxResult> {
    return this.#write("bump_bond", [bytes32(bondId)], signer, opts);
  }

  async bumpRepo(signer: Signer, repo: string, maintainer: string, opts: WriteCallOptions = {}): Promise<TxResult> {
    return this.#write("bump_repo", [str(canonicalRepo(repo)), addr(maintainer)], signer, opts);
  }

  // ---- internals ------------------------------------------------------------

  async #findBond(bondId: string): Promise<Bond | undefined> {
    try {
      return await this.getBond(bondId);
    } catch (e) {
      if (e instanceof ContractError && e.code === 4) return undefined;
      throw e;
    }
  }

  async #requireMaintainer(signer: Signer, bondId: string): Promise<void> {
    const bond = await this.getBond(validateBondId(bondId));
    if (bond.maintainer !== signer.publicKey) {
      throw new NotAllowedError(`The signing key ${signer.publicKey} is not this bond's maintainer (${bond.maintainer}); only the maintainer can accept or slash.`);
    }
  }

  /** Say plainly that the payer cannot cover the deposit, before the contract fails with a bare number. */
  async #requireFunds(payer: string, token: string, amount: bigint, fee: bigint): Promise<void> {
    if (token === nativeTokenId(this.passphrase)) {
      const acc = await this.transport.nativeAccount(payer);
      if (!acc) throw new FundsError("AccountNotFound", `Account ${payer} does not exist on testnet yet. Fund it with Friendbot ("arrabon setup" does this).`);
      const spendable = acc.balance > acc.reserve ? acc.balance - acc.reserve : 0n;
      if (spendable < amount + fee) {
        throw new FundsError("InsufficientBalance", `Account ${payer} can spend ${formatAmount(spendable)} XLM (after its ${formatAmount(acc.reserve)} XLM reserve), but this needs ${formatAmount(amount)} XLM for the deposit${fee > 0n ? ` and up to ${formatAmount(fee)} XLM for the fee` : " plus the fee"}.`);
      }
      return;
    }
    if (fee > 0n) return; // the token balance was already checked before simulation
    const balance = await this.tokenBalance(payer, token);
    if (balance === null) throw this.#noTrustline(payer, token);
    if (balance < amount) throw new FundsError("InsufficientBalance", `Account ${payer} holds ${describeAmount(balance, token, this.passphrase)}, but the deposit is ${formatAmount(amount)}.`);
  }

  #fundsFromToken(e: BondError, payer: string, token: string, amount: bigint): BondError {
    if (!(e instanceof TokenError) || e.contractId !== token) return e;
    if (e.tokenCode === 13) return this.#noTrustline(payer, token);
    if (e.tokenCode === 10) return new FundsError("InsufficientBalance", `Account ${payer} cannot cover a deposit of ${describeAmount(amount, token, this.passphrase)}.`);
    return e;
  }

  #noTrustline(payer: string, token: string): FundsError {
    const usdc = tokenSymbol(token, this.passphrase) === "USDC";
    return new FundsError("NoTrustline", `Account ${payer} is not set up to hold ${usdc ? "USDC" : `token ${token}`} yet. Run "arrabon setup --token ${usdc ? "USDC" : token}", then get some of it.`);
  }

  async #write(method: string, args: xdr.ScVal[], signer: Signer, opts: WriteCallOptions, transfer?: ExpectedTransfer, contract = this.contractId): Promise<TxResult> {
    const out = await this.transport.write(method, args, signer, { dryRun: opts.dryRun ?? false, onReview: opts.onReview, transfer, contract });
    return {
      dryRun: out.dryRun,
      contract,
      maxFeeStroops: out.maxFeeStroops,
      ...(out.hash !== undefined ? { hash: out.hash, explorerUrl: txExplorerUrl(out.hash) } : {}),
      ...(out.ledger !== undefined ? { ledger: out.ledger } : {}),
    };
  }
}

function recoveryFor(err: BondError, ids: { nonce: string; marker: string; bondId: string }, hash: string | undefined, idTaken: boolean): Recovery {
  const submitted: Recovery["submitted"] = !(err instanceof TransactionError) || err.status === "REJECTED" ? "no" : err.status === "UNKNOWN" ? "maybe" : "failed";
  const advice =
    submitted === "maybe"
      ? "The deposit may be locked. Retry with this same nonce: it returns the bond if it landed and cannot lock a second deposit. Do not retry without the nonce."
      : idTaken
        ? "No deposit was locked. Somebody else took this bond id; retry without a nonce to get a fresh one."
        : "No deposit was locked. Fix the cause, then retry (this nonce can be reused).";
  return { ...ids, ...(hash !== undefined ? { hash, explorerUrl: txExplorerUrl(hash) } : {}), submitted, advice };
}
