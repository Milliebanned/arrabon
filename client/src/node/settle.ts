import type { BondClient } from "../client.js";
import { ConfigError, RpcError, toBondError } from "../errors.js";
import type { FetchLike } from "../github.js";

const BOT = "github-actions[bot]";
/** The hidden header of the bot's own comment (action/src/core/state.ts). Anchored: text further down is never read. */
const BOND_RE = /^<!-- submission-bond:v1 -->\r?\n(?:<!-- submission-bond:(?:closed|since|need)=[^\n]* -->\r?\n)*<!-- submission-bond:bond=([0-9a-f]{64}) -->/;
const PER_PAGE = 100;

export interface Settlement {
  number: number;
  decision: "accept" | "slash";
  /** What the maintainer did on GitHub. */
  why: string;
  bondId: string;
  amount: bigint;
  token: string;
}
export interface Skipped {
  number: number;
  why: string;
}

interface Item {
  number: number;
  labels: { name?: string }[];
  pull_request?: { merged_at?: string | null };
}

/**
 * What did the maintainer already decide on GitHub? Merging and labelling both need write or triage access, so an author
 * cannot do either to their own submission. Closing does not count: authors can close and reopen their own.
 */
export function decisionFor(item: Item): Pick<Settlement, "decision" | "why"> | "both" | null {
  const has = (name: string) => item.labels.some((l) => l.name?.toLowerCase() === name);
  const merged = Boolean(item.pull_request?.merged_at);
  const good = merged || has("accepted");
  if (good && has("spam")) return "both";
  if (good) return { decision: "accept", why: merged ? "merged" : 'labelled "accepted"' };
  return has("spam") ? { decision: "slash", why: 'labelled "spam"' } : null;
}

/** Read the maintainer's decisions from GitHub and match each with its open deposit on Stellar. Changes nothing. */
export async function planSettlements(
  client: BondClient,
  repo: string,
  maintainer: string,
  opts: { fetch?: FetchLike | undefined; token?: string | undefined } = {},
): Promise<{ ready: Settlement[]; skipped: Skipped[] }> {
  const get = async <T>(path: string): Promise<T> => {
    const url = `https://api.github.com/repos/${repo}/${path}`;
    let res: Response;
    try {
      res = await (opts.fetch ?? fetch)(url, {
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: { accept: "application/vnd.github+json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
      });
    } catch (e) {
      throw new RpcError(`Could not read ${url}: ${(e as Error).message}`, { cause: e });
    }
    if (res.status === 403 || res.status === 429) throw new RpcError("GitHub's hourly request limit is used up, or the token may not read this project. Try again later, or set GITHUB_TOKEN.");
    if (res.status === 404 || res.status === 401) throw new ConfigError(`GitHub does not show ${repo}. If it is private, set GITHUB_TOKEN to a token that can read it.`);
    if (!res.ok) throw new RpcError(`GitHub answered ${res.status} for ${url}.`);
    return (await res.json()) as T;
  };

  const items: Item[] = [];
  for (let page = 1; ; page++) {
    const rows = await get<Item[]>(`issues?state=all&labels=bond%3Aposted&per_page=${PER_PAGE}&page=${page}`);
    items.push(...rows);
    if (rows.length < PER_PAGE) break;
  }

  const ready: Settlement[] = [];
  const skipped: Skipped[] = [];
  for (const item of items) {
    const d = decisionFor(item);
    if (d === null) continue;
    const skip = (why: string) => void skipped.push({ number: item.number, why });
    if (d === "both") {
      skip('it is labelled "spam" but also accepted; remove one of the two');
      continue;
    }
    const comments = await get<{ body?: string; user?: { login: string } | null }[]>(`issues/${item.number}/comments?per_page=${PER_PAGE}`);
    const bondId = comments.filter((c) => c.user?.login === BOT).map((c) => BOND_RE.exec(c.body ?? "")?.[1]).find(Boolean);
    if (!bondId) {
      skip("the bot's comment with the deposit was not found");
      continue;
    }
    try {
      const bond = await client.getBond(bondId);
      if (bond.repo !== repo || bond.maintainer !== maintainer) skip("its deposit belongs to another project or maintainer");
      else if (bond.status !== "Open") skip("its deposit is already settled; the bot will update the label");
      else if (Number(bond.deadline) * 1000 <= Date.now()) skip('the time to decide is over; the deposit can only go back to the payer ("arrabon claim-timeout")');
      else ready.push({ number: item.number, ...d, bondId, amount: bond.amount, token: bond.token });
    } catch (e) {
      skip(toBondError(e).message);
    }
  }
  return { ready, skipped };
}
