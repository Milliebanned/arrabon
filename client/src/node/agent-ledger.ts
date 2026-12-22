import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { formatAmount } from "../amount.js";
import { BondError, ConfigError } from "../errors.js";

export const defaultStateFile = () => join(homedir(), ".submission-bond", "agent-state.json");

/** pending: reserved, outcome not confirmed. open/settled: seen on-chain. released: never took effect. */
export type EntryState = "pending" | "open" | "settled" | "released";

export interface LedgerEntry {
  bondId: string;
  contract: string;
  repo: string;
  /** Lowercase GitHub login. */
  login: string;
  nonce: string;
  token: string;
  amount: bigint;
  maxFeeStroops: bigint;
  hash: string;
  createdAt: number;
  state: EntryState;
}

export interface LedgerLimits {
  /** Total deposits ever posted per token, refunded or not, in smallest units. */
  budget: bigint;
  /** Total of maximum fees ever signed, in stroops. */
  feeBudget: bigint;
  maxOpen: number;
  allowDuplicates: boolean;
}

/** The operator's limits forbid this bond. Nothing was signed. */
export class BudgetError extends BondError {
  constructor(message: string) {
    super("BudgetError", message);
  }
}

export class DuplicateBondError extends BondError {
  constructor(readonly entry: LedgerEntry) {
    super(
      "DuplicateBond",
      `This agent already has an unsettled bond for ${entry.repo} as ${entry.login} (bond ${entry.bondId}). Use its line instead of posting again: "Bond-Nonce: ${entry.nonce}". Only the operator can allow several at once (BOND_ALLOW_DUPLICATES=1).`,
    );
  }
}

const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isLive = (e: LedgerEntry) => e.state === "pending" || e.state === "open";

/**
 * What this agent has spent, kept on disk so a restart or a second process cannot reset the limits.
 * Every change is made under a lock file and written atomically. An unreadable file stops spending.
 */
export class AgentLedger {
  constructor(readonly path: string) {}

  list(): LedgerEntry[] {
    if (!existsSync(this.path)) return [];
    try {
      const raw = JSON.parse(readFileSync(this.path, "utf8")) as { version: number; entries: Array<Record<string, unknown>> };
      if (raw.version !== 1 || !Array.isArray(raw.entries)) throw new Error("unexpected format");
      return raw.entries.map((e) => ({ ...(e as unknown as LedgerEntry), amount: BigInt(e.amount as string), maxFeeStroops: BigInt(e.maxFeeStroops as string) }));
    } catch (e) {
      throw new ConfigError(`The agent state file ${this.path} cannot be read (${(e as Error).message}). Refusing to spend without knowing what was already spent.`);
    }
  }

  /** Check every limit and record the bond, in one step. Call right before signing. */
  async reserve(entry: Omit<LedgerEntry, "state" | "createdAt">, limits: LedgerLimits): Promise<void> {
    await this.#locked((entries) => {
      const previous = entries.find((e) => e.bondId === entry.bondId);
      const others = entries.filter((e) => e !== previous);
      const here = others.filter((e) => e.contract === entry.contract && isLive(e));

      const twin = here.find((e) => e.repo === entry.repo && e.login === entry.login);
      if (twin && !limits.allowDuplicates) throw new DuplicateBondError(twin);
      if (here.length >= limits.maxOpen) {
        throw new BudgetError(`This agent already has ${here.length} unsettled bonds, the most the operator allows (BOND_MAX_OPEN). Wait for one to be settled.`);
      }
      const spent = others.filter((e) => e.token === entry.token && e.state !== "released").reduce((s, e) => s + e.amount, 0n);
      if (spent + entry.amount > limits.budget) {
        throw new BudgetError(`Posting ${formatAmount(entry.amount)} would bring this agent's total to ${formatAmount(spent + entry.amount)}, over the operator's budget of ${formatAmount(limits.budget)} (BOND_BUDGET_TOTAL). Refunds do not restore the budget; only the operator can raise it.`);
      }
      // Fees count even for released entries (a failed transaction still pays) and for earlier tries of this same bond.
      const fees = entries.reduce((s, e) => s + e.maxFeeStroops, 0n) + entry.maxFeeStroops;
      if (fees > limits.feeBudget) {
        throw new BudgetError(`This would bring the network fees this agent has agreed to pay to ${formatAmount(fees)} XLM, over the operator's budget of ${formatAmount(limits.feeBudget)} XLM (BOND_FEE_BUDGET).`);
      }
      return [...others, { ...entry, maxFeeStroops: entry.maxFeeStroops + (previous?.maxFeeStroops ?? 0n), createdAt: Date.now(), state: "pending" }];
    });
  }

  async setState(bondId: string, state: EntryState): Promise<void> {
    await this.#locked((entries) => entries.map((e) => (e.bondId === bondId ? { ...e, state } : e)));
  }

  async #locked(change: (entries: LedgerEntry[]) => LedgerEntry[]): Promise<void> {
    const lock = `${this.path}.lock`;
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const giveUp = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        closeSync(openSync(lock, "wx", 0o600));
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw new ConfigError(`Cannot write the agent state file ${this.path}: ${(e as NodeJS.ErrnoException).code}.`);
        try {
          // The lock is only held for a few milliseconds; an old one was left by a crash.
          if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true });
        } catch {
          // released in the meantime
        }
        if (Date.now() > giveUp) throw new ConfigError(`The agent state file ${this.path} stays locked by another process.`);
        await sleep(25);
      }
    }
    try {
      const next = change(this.list());
      const tmp = `${this.path}.${process.pid}.tmp`;
      const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
      writeFileSync(tmp, JSON.stringify({ version: 1, entries: next }, big, 2) + "\n", { mode: 0o600 });
      renameSync(tmp, this.path);
    } finally {
      rmSync(lock, { force: true });
    }
  }
}
