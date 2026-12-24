import type { BondClient } from "./client.js";
import { ConfigError, ContractError, RpcError } from "./errors.js";
import { canonicalRepo } from "./id.js";
import { parseRepoConfigFile } from "./repofile.js";
import type { RepoConfig, RepoConfigFile } from "./types.js";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const MAX_BYTES = 64 * 1024;

export function repoConfigUrl(repo: string): string {
  const r = canonicalRepo(repo);
  if (r.split("/").some((part) => part === "." || part === "..")) throw new ConfigError(`"${r}" is not a GitHub repository name.`);
  return `https://raw.githubusercontent.com/${r}/HEAD/.github/arrabon.json`;
}

/** Read a page, trying again when the connection drops. An answer from the server, or a timeout, is never retried. */
export async function getWithRetry(fetchImpl: FetchLike, url: string, init: RequestInit = {}, waits: number[] = [300, 1000]): Promise<Response> {
  for (const wait of waits) {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      if (e instanceof Error && e.name === "TimeoutError") throw e;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
  return fetchImpl(url, { ...init, signal: AbortSignal.timeout(15_000) });
}

/**
 * Read .github/arrabon.json from the repo's default branch, over HTTPS, and check that it is about that repo.
 * This is the only trustworthy source for a repo's maintainer address: issue text, forks and pull request branches are not.
 */
export async function fetchRepoConfigFile(repo: string, fetchImpl: FetchLike = (u, i) => fetch(u, i)): Promise<RepoConfigFile> {
  const url = repoConfigUrl(repo);
  const wanted = canonicalRepo(repo);
  let body: string;
  try {
    const res = await getWithRetry(fetchImpl, url, { redirect: "error" });
    if (res.status === 404) throw new ConfigError(`${wanted} has no .github/arrabon.json on its default branch, so it does not ask for deposits (or it is private).`);
    if (!res.ok) throw new RpcError(`GitHub answered ${res.status} for ${url}.`);
    body = await res.text();
  } catch (e) {
    if (e instanceof ConfigError || e instanceof RpcError) throw e;
    throw new RpcError(`Could not read ${url}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (body.length > MAX_BYTES) throw new ConfigError("arrabon.json is too large.");
  const file = parseRepoConfigFile(body);
  if (file.repo !== wanted) throw new ConfigError(`The arrabon.json in ${wanted} is written for a different repository; refusing to use it.`);
  return file;
}

/** The file names a contract, but only the operator chooses which contract is trusted. */
export function assertTrustedContract(file: RepoConfigFile, contractId: string): void {
  if (file.contract !== contractId) {
    throw new ConfigError(
      `The repository's arrabon.json names contract ${file.contract}, but this client trusts ${contractId}. Refusing to continue. Only the operator can choose to trust another contract (--contract or BOND_CONTRACT).`,
    );
  }
}

export interface RepoPolicy {
  file: RepoConfigFile;
  /** The rules stored on-chain for (repo, maintainer). */
  rules: RepoConfig;
}

/** Everything needed before posting a bond: the repo's own file, checked against the trusted contract and the chain. */
export async function loadRepoPolicy(client: BondClient, repo: string, opts: { fetch?: FetchLike | undefined; file?: RepoConfigFile | undefined } = {}): Promise<RepoPolicy> {
  const file = opts.file ?? (await fetchRepoConfigFile(repo, opts.fetch));
  assertTrustedContract(file, client.contractId);
  const rules = await client.getRepo(file.repo, file.maintainer);
  if (rules.token !== file.token) throw new ContractError(11);
  return { file, rules };
}
