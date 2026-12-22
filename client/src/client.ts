import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { enforceCap, formatAmount, resolveCap } from "./amount.js";
import { ContractError, ValidationError, BondError } from "./errors.js";
import { txExplorerUrl } from "./explorer.js";
import { bondIdToBytes, canonicalRepo, deriveBondId, newNonce, validateBondId, validateLogin, validateNonce, validateRepo } from "./id.js";
import type { Signer } from "./keys.js";
import { formatMarker } from "./marker.js";
import type { Transport } from "./transport.js";
import { STATUS_LABELS, type Bond, type BondStatus, type RepoConfig, type TxResult } from "./types.js";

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

export interface PostBondOptions {
  repo: string;
  /** The maintainer address the repo's rules are registered under. */
  maintainer: string;
  /** If set, refuse unless the repo's on-chain token equals this (e.g. from .github/submission-bond.json). */
  expectedToken?: string | undefined;
  /** Longest lock-up (seconds) the payer accepts. Defaults to the window just read from the contract. */
  maxLockupSecs?: bigint | undefined;
  githubLogin: string;
  /** Smallest units. Defaults to the repo's min_amount. */
  amount?: bigint | undefined;
  /** Generated when omitted. */
  nonce?: string | undefined;
  /** Spending cap in smallest units. When set, amounts above it are refused. */
  cap?: bigint | undefined;
  dryRun?: boolean | undefined;
  /** Called with the nonce BEFORE anything is submitted, so it can be saved even if confirmation is slow. */
  onPrepared?: ((p: { nonce: string; bondId: string; marker: string; amount: bigint; maintainer: string; token: string; maxTimeoutSecs: bigint; windowSecs: bigint }) => void) | undefined;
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
  maxTimeoutSecs: bigint;
  windowSecs: bigint;
}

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

  // ---- reads ----------------------------------------------------------------

  /** Rules are keyed by (repo, maintainer). The repo is lowercased before the call. */
  async getRepo(repo: string, maintainer: string): Promise<RepoConfig> {
    return decodeRepoConfig(await this.transport.read("get_repo", [str(canonicalRepo(repo)), addr(maintainer)]));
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
    if (repoConfig) {
      if (bond.amount < repoConfig.minAmount) problems.push(`Bond amount ${formatAmount(bond.amount)} is below the repo minimum ${formatAmount(repoConfig.minAmount)}.`);
    }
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

  async registerRepo(
    signer: Signer,
    p: { repo: string; token: string; minAmount: bigint; timeoutSecs: bigint },
    dryRun = false,
  ): Promise<TxResult> {
    const repo = canonicalRepo(p.repo);
    return this.#write("register_repo", [str(repo), addr(signer.publicKey), addr(p.token), i128(p.minAmount), u64(p.timeoutSecs)], signer, dryRun);
  }

  async updateRepo(
    signer: Signer,
    p: { repo: string; minAmount: bigint; timeoutSecs: bigint; active: boolean },
    dryRun = false,
  ): Promise<TxResult> {
    const repo = canonicalRepo(p.repo);
    return this.#write("update_repo", [str(repo), addr(signer.publicKey), i128(p.minAmount), u64(p.timeoutSecs), bool(p.active)], signer, dryRun);
  }

  /**
   * Lock a deposit. Reads the repo rules for (repo, maintainer) first, then signs post_bond naming the token and
   * the longest lock-up (`max_timeout_secs`) that were just read, so the payer's signature pins what they saw.
   * Refuses locally when the amount is below the minimum or over the cap, the repo is inactive, the on-chain token
   * differs from `expectedToken`, or the repo's window exceeds `maxLockupSecs`. The payer is the transaction source account.
   */
  async postBond(signer: Signer, o: PostBondOptions): Promise<PostBondResult> {
    const repo = canonicalRepo(o.repo);
    validateLogin(o.githubLogin);
    const rules = await this.getRepo(repo, o.maintainer);
    if (!rules.active) throw new ContractError(10);
    if (o.expectedToken !== undefined && o.expectedToken !== rules.token) throw new ContractError(11);
    const maxLockup = o.maxLockupSecs ?? rules.timeoutSecs;
    if (rules.timeoutSecs > maxLockup) throw new ContractError(12);
    const amount = o.amount ?? rules.minAmount;
    if (amount <= 0n) throw new ValidationError("Amount must be greater than zero.");
    if (amount < rules.minAmount) throw new ContractError(6);
    if (o.cap !== undefined) enforceCap(amount, o.cap);
    const nonce = o.nonce !== undefined ? validateNonce(o.nonce) : newNonce();
    const bondId = deriveBondId(repo, o.githubLogin, nonce);
    const marker = formatMarker(nonce);
    o.onPrepared?.({ nonce, bondId, marker, amount, maintainer: o.maintainer, token: rules.token, maxTimeoutSecs: maxLockup, windowSecs: rules.timeoutSecs });
    const tx = await this.#write(
      "post_bond",
      [bytes32(bondId), str(repo), addr(o.maintainer), addr(rules.token), addr(signer.publicKey), i128(amount), u64(maxLockup)],
      signer,
      o.dryRun ?? false,
    );
    return { ...tx, repo, githubLogin: o.githubLogin, nonce, bondId, marker, amount, maintainer: o.maintainer, token: rules.token, payer: signer.publicKey, maxTimeoutSecs: maxLockup, windowSecs: rules.timeoutSecs };
  }

  async accept(signer: Signer, bondId: string, dryRun = false): Promise<TxResult> {
    await this.#requireMaintainer(signer, bondId);
    return this.#write("accept", [bytes32(bondId)], signer, dryRun);
  }

  async slash(signer: Signer, bondId: string, dryRun = false): Promise<TxResult> {
    await this.#requireMaintainer(signer, bondId);
    return this.#write("slash", [bytes32(bondId)], signer, dryRun);
  }

  /** Anyone may call this once the deadline has passed. The signer only pays the fee. */
  async claimTimeout(signer: Signer, bondId: string, dryRun = false): Promise<TxResult> {
    validateBondId(bondId);
    return this.#write("claim_timeout", [bytes32(bondId)], signer, dryRun);
  }

  async bumpBond(signer: Signer, bondId: string, dryRun = false): Promise<TxResult> {
    validateBondId(bondId);
    return this.#write("bump_bond", [bytes32(bondId)], signer, dryRun);
  }

  async bumpRepo(signer: Signer, repo: string, maintainer: string, dryRun = false): Promise<TxResult> {
    return this.#write("bump_repo", [str(canonicalRepo(repo)), addr(maintainer)], signer, dryRun);
  }

  // ---- internals ------------------------------------------------------------

  async #requireMaintainer(signer: Signer, bondId: string): Promise<void> {
    const bond = await this.getBond(validateBondId(bondId));
    if (bond.maintainer !== signer.publicKey) {
      throw new ValidationError(`The signing key ${signer.publicKey} is not this bond's maintainer (${bond.maintainer}); only the maintainer can accept or slash.`);
    }
  }

  async #write(method: string, args: xdr.ScVal[], signer: Signer, dryRun: boolean): Promise<TxResult> {
    const out = await this.transport.write(method, args, signer, { dryRun });
    const res: TxResult = { dryRun: out.dryRun };
    if (out.hash !== undefined) {
      res.hash = out.hash;
      res.explorerUrl = txExplorerUrl(out.hash);
    }
    if (out.ledger !== undefined) res.ledger = out.ledger;
    if (out.minResourceFee !== undefined) res.minResourceFee = out.minResourceFee;
    return res;
  }
}

