import { canonicalRepo, parseAmount, ValidationError } from "../../client/src/browser.js";

export interface Fields {
  repo: string;
  amount: string;
  token: string;
  days: string;
}

/** People paste the address of their project as often as its name. */
const repoName = (text: string) => text.trim().replace(/^https:\/\/github\.com\//i, "").replace(/(\.git)?\/*$/, "");

export interface Project {
  repo: string;
  minAmount: bigint;
  token: "XLM" | "USDC";
  timeoutSecs: bigint;
  branch: string;
}

/** The setup form, checked before the wallet is asked for anything. Unlike `fill`, it never swaps in a default. */
export function projectFrom(f: Fields & { branch: string }): Project {
  const repo = repoName(f.repo);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ValidationError("Enter your project as owner/name, the way GitHub shows it.");
  const days = f.days.trim();
  if (!/^\d{1,2}$/.test(days) || Number(days) < 1 || Number(days) > 30) throw new ValidationError("Days to decide must be a whole number from 1 to 30.");
  const branch = f.branch.trim();
  if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(branch)) throw new ValidationError("Enter the name of your main branch, for example main.");
  return { repo: canonicalRepo(repo), branch, minAmount: parseAmount(f.amount), token: f.token === "USDC" ? "USDC" : "XLM", timeoutSecs: BigInt(days) * 86_400n };
}

/** What the guide's commands show. Text that is not a plain value never reaches a command somebody may paste into a terminal. */
export function fill(f: Fields): Fields {
  const repo = repoName(f.repo);
  const amount = f.amount.trim();
  const days = f.days.trim();
  return {
    repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : "owner/name",
    amount: /^\d{1,9}(\.\d{1,7})?$/.test(amount) && Number(amount) > 0 ? amount : "5",
    token: f.token === "USDC" ? "USDC" : "XLM",
    days: /^\d{1,2}$/.test(days) && Number(days) >= 1 && Number(days) <= 30 ? days : "14",
  };
}
