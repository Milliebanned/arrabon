import type { Bond, RepoRecord } from "../../client/src/browser.js";

/** 50000000n -> "5", 12500000n -> "1.25" */
export function decimal(units: bigint): string {
  const whole = units / 10_000_000n;
  const frac = (units % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

export const short = (id: string) => (id.length > 14 ? `${id.slice(0, 5)}…${id.slice(-5)}` : id);

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export function duration(secs: number): string {
  if (secs >= 172_800) return plural(Math.round(secs / 86_400), "day");
  if (secs >= 7_200) return plural(Math.round(secs / 3_600), "hour");
  if (secs >= 120) return plural(Math.round(secs / 60), "minute");
  return plural(Math.max(0, Math.ceil(secs)), "second");
}

export const when = (secs: number) =>
  new Date(secs * 1000).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function record(r: RepoRecord): string {
  if (r.posted === 0) return "No deposits yet";
  const open = r.posted - r.accepted - r.slashed - r.timedOut;
  return `${plural(r.posted, "deposit")}: ${r.accepted} accepted, ${r.slashed} marked as spam, ${r.timedOut} refunded after no answer, ${open} open`;
}

export type Stage = "waiting" | "due" | "accepted" | "slashed" | "refunded";

/** What a deposit means right now. "Open" on the contract covers two different situations: waiting, and overdue. */
export function stageOf(bond: Pick<Bond, "status" | "deadline">, nowSecs: number): Stage {
  if (bond.status === "Accepted") return "accepted";
  if (bond.status === "Slashed") return "slashed";
  if (bond.status === "TimedOut") return "refunded";
  return nowSecs >= Number(bond.deadline) ? "due" : "waiting";
}

export const STAGE_TEXT: Record<Stage, string> = {
  waiting: "Waiting for the maintainer",
  due: "No answer in time: refund is due",
  accepted: "Accepted: paid back",
  slashed: "Marked as spam: locked for good",
  refunded: "No answer in time: paid back",
};

export interface Prefill {
  repo?: string;
  login?: string;
  item?: number;
  /** What the bot asked for, when that is more than the project's minimum. */
  amount?: bigint;
  bond?: string;
}

/**
 * The deposit to pay. A bot comment may ask for more than the minimum from someone with several submissions waiting, up
 * to 16 times; anything else in a link is ignored.
 */
export function depositToPay(minimum: bigint, asked: bigint | undefined): bigint {
  return asked !== undefined && asked > minimum && asked <= minimum * 16n ? asked : minimum;
}

/** Read the link a bot comment gives. Anything malformed is dropped, so a crafted link can only fill in valid text. */
export function prefillFrom(search: string): Prefill {
  const q = new URLSearchParams(search);
  const out: Prefill = {};
  const repo = q.get("repo")?.toLowerCase();
  if (repo && repo.length <= 128 && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(repo)) out.repo = repo;
  const login = q.get("login");
  if (login && /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(login)) out.login = login;
  const item = q.get("item");
  if (out.repo && item && /^[1-9][0-9]{0,8}$/.test(item)) out.item = Number(item);
  const amount = /^([0-9]{1,9})(?:\.([0-9]{1,7}))?$/.exec(q.get("amount") ?? "");
  if (out.item && amount) out.amount = BigInt(amount[1]! + (amount[2] ?? "").padEnd(7, "0"));
  const bond = q.get("bond")?.toLowerCase();
  if (bond && /^[0-9a-f]{64}$/.test(bond)) out.bond = bond;
  return out;
}

export const itemUrl = (repo: string, item: number) => `https://github.com/${repo}/issues/${item}`;

/** GitHub's "create a file" page, filled in. It needs the branch by name: HEAD is "not found" there. */
export const newFileUrl = (repo: string, branch: string, path: string, text: string) => `https://github.com/${repo}/new/${branch}?${new URLSearchParams({ filename: path, value: text })}`;

export const newIssueUrl = (repo: string, marker: string) =>
  `https://github.com/${repo}/issues/new?${new URLSearchParams({ title: "Trying Arrabon", body: `Write your report here.\n\n${marker}\n` })}`;
