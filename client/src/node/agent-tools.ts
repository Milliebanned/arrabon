import { z } from "zod";
import { enforceCap, formatAmount, parseAmount } from "../amount.js";
import type { BondClient } from "../client.js";
import type { Env } from "../config.js";
import { SLASH_NOTICE } from "../constants.js";
import { ConfigError, ContractError, TransactionError, toBondError } from "../errors.js";
import { loadRepoPolicy, type FetchLike, type RepoPolicy } from "../github.js";
import { canonicalRepo, validateLogin, validateNonce } from "../id.js";
import { serializeBond, serializeRepo } from "../serialize.js";
import type { Signer } from "../signer.js";
import type { RepoConfigFile } from "../types.js";
import { describeAmount } from "../tokens.js";
import { DuplicateBondError, type AgentLedger } from "./agent-ledger.js";
import { loadAgentPolicy, type AgentPolicy } from "./agent-policy.js";

const repoField = z.string().min(3).max(140).describe('GitHub repository as "owner/name".');
const loginField = z.string().min(1).max(46).describe("GitHub login of the account that will author the issue or pull request. The bond only counts for this login.");
const nonceField = z.string().describe("The 32-hex-character nonce from a Bond-Nonce line.");

export const getRepoRuleInput = { repo: repoField };
export const postBondInput = {
  repo: repoField,
  github_login: loginField,
  amount: z.string().optional().describe('Deposit in decimal tokens, e.g. "1.5". Defaults to the repo minimum. Pass more only if the project bot asked for it on this submission and the user agreed.'),
  nonce: nonceField.optional().describe("Only for retrying: the nonce returned by an earlier post_bond call. Returns the existing bond if it was posted, so a retry never locks a second deposit."),
};
export const checkBondInput = { repo: repoField, github_login: loginField, nonce: nonceField };

export interface ToolReply {
  ok: boolean;
  [k: string]: unknown;
}

export interface AgentToolDeps {
  client: BondClient;
  /** Loaded lazily so read-only tools work without a key. */
  getSigner: () => Signer;
  ledger: AgentLedger;
  env: Env;
  fetch?: FetchLike | undefined;
}

// The file is written by strangers and an agent reads this reply, so only text that is a GitHub login gets through.
const LOGIN_RE = /^[a-z\d](?:[a-z\d-]{0,38})(?:\[bot\])?$/i;
const ASSOCIATION_RE = /^(OWNER|MEMBER|COLLABORATOR|CONTRIBUTOR|FIRST_TIME_CONTRIBUTOR|FIRST_TIMER|MANNEQUIN|NONE)$/i;
const MAX_LOGINS = 50;

function whoPaysNothing(file: RepoConfigFile) {
  const logins = file.trusted.map((t) => t.trim()).filter((t) => LOGIN_RE.test(t));
  const left_out = file.trusted.length - Math.min(logins.length, MAX_LOGINS);
  return { logins: logins.slice(0, MAX_LOGINS), ...(left_out > 0 ? { left_out } : {}), github_associations: file.trustedAssociations.filter((a) => ASSOCIATION_RE.test(a)) };
}

function failure(err: unknown): ToolReply {
  const e = toBondError(err);
  // Only ever hand back a marker line that may have a bond behind it: an agent would paste any other one too.
  const twin = e instanceof DuplicateBondError ? { existing: { nonce: e.entry.nonce, marker: `Bond-Nonce: ${e.entry.nonce}`, bond_id: e.entry.bondId, transaction_hash: e.entry.hash } } : {};
  const r = e.recovery;
  const recovery = r && !(e instanceof DuplicateBondError) ? { recovery: { nonce: r.nonce, ...(r.submitted === "maybe" ? { marker: r.marker } : {}), bond_id: r.bondId, transaction_hash: r.hash, explorer_url: r.explorerUrl, submitted: r.submitted, advice: r.advice } } : {};
  return { ok: false, error: e.name, message: e.message, ...twin, ...recovery };
}

/** The repo's maintainer always comes from its own file on GitHub, never from the conversation. */
async function repoPolicy(deps: AgentToolDeps, repo: string, pinned?: string): Promise<RepoPolicy> {
  const p = await loadRepoPolicy(deps.client, canonicalRepo(repo), { fetch: deps.fetch });
  if (pinned !== undefined && p.file.maintainer !== pinned) throw new ConfigError(`This server is limited to the maintainer ${pinned} (BOND_MAINTAINER), but the repo names ${p.file.maintainer}.`);
  return p;
}

export async function getRepoRule(deps: AgentToolDeps, args: { repo: string }): Promise<ToolReply> {
  try {
    const { file, rules } = await repoPolicy(deps, args.repo, deps.env.BOND_MAINTAINER?.trim() || undefined);
    const record = await deps.client.getRecord(file.repo, file.maintainer);
    return {
      ok: true,
      repo: file.repo,
      ...serializeRepo(rules, deps.client.passphrase),
      record,
      if_slashed: SLASH_NOTICE,
      who_pays_nothing: {
        ...whoPaysNothing(file),
        also: "The project may exempt people with merged work elsewhere or on its vouch list. Its bot decides. If the person may be exempt, open the submission first and post a deposit only if the bot asks: an exempt person's deposit is locked for nothing until the window ends.",
      },
      note: "record counts how this maintainer settled earlier bonds for this repo; many slashes mean a higher risk of losing the deposit. The deposit is refunded if the maintainer accepts, or if nobody decides before the window (timeoutSecs) ends. The counts can be inflated by a maintainer who deposits to themselves, and a new maintainer address starts at zero. Testnet tokens have no value.",
    };
  } catch (e) {
    return failure(e);
  }
}

/** Before counting open bonds, look up which of the recorded ones are finished or never landed. */
async function refreshLedger(deps: AgentToolDeps): Promise<void> {
  const NEVER_LANDED_AFTER_MS = 10 * 60_000; // far beyond the transaction time limit
  for (const e of deps.ledger.list()) {
    if (e.contract !== deps.client.contractId || (e.state !== "pending" && e.state !== "open")) continue;
    try {
      const state = (await deps.client.getBond(e.bondId)).status === "Open" ? "open" : "settled";
      if (state !== e.state) await deps.ledger.setState(e.bondId, state);
    } catch (err) {
      if (!(err instanceof ContractError && err.code === 4)) throw err;
      if (e.state === "pending" && Date.now() - e.createdAt > NEVER_LANDED_AFTER_MS) await deps.ledger.setState(e.bondId, "released");
    }
  }
}

export async function postBondTool(deps: AgentToolDeps, args: { repo: string; github_login: string; amount?: string | undefined; nonce?: string | undefined }): Promise<ToolReply> {
  try {
    const { client, ledger } = deps;
    const login = validateLogin(args.github_login);
    const nonce = args.nonce !== undefined ? validateNonce(args.nonce) : undefined;
    const limits: AgentPolicy = loadAgentPolicy(deps.env, client.passphrase);
    const { file, rules } = await repoPolicy(deps, args.repo, limits.maintainer);
    if (!limits.tokens.includes(rules.token)) throw new ConfigError(`This repo wants deposits in token ${rules.token}, which the operator has not allowed (BOND_TOKENS).`);
    const amount = args.amount === undefined ? rules.minAmount : parseAmount(args.amount);
    enforceCap(amount, limits.cap); // before any key is loaded
    const signer = deps.getSigner();
    await refreshLedger(deps);

    let reserved: string | undefined;
    const release = async () => {
      if (reserved !== undefined) await ledger.setState(reserved, "released");
      reserved = undefined;
    };
    try {
      const r = await client.postBond(signer, {
        repo: file.repo, maintainer: file.maintainer, githubLogin: login, amount, nonce, cap: limits.cap, expectedToken: file.token, maxLockupSecs: rules.timeoutSecs,
        onPrepared: async (p) => {
          await release();
          await ledger.reserve({ bondId: p.bondId, contract: p.contract, repo: p.repo, login: login.toLowerCase(), nonce: p.nonce, token: p.token, amount: p.amount, maxFeeStroops: p.maxFeeStroops, hash: p.hash }, limits);
          reserved = p.bondId;
        },
      });
      // The bond exists: from here on a bookkeeping error must not hide it. The entry stays "pending", which still counts.
      await ledger.setState(r.bondId, r.status === undefined || r.status === "Open" ? "open" : "settled").catch(() => {});
      return {
        ok: true,
        already_posted: r.alreadyPosted,
        ...(r.status ? { status: r.status } : {}),
        marker: r.marker,
        instruction: `Add this exact line to the body of the issue or pull request authored by GitHub user "${login}": ${r.marker}`,
        nonce: r.nonce,
        bond_id: r.bondId,
        amount: describeAmount(r.amount, r.token, client.passphrase),
        amount_units: r.amount.toString(),
        max_fee_xlm: formatAmount(r.maxFeeStroops),
        payer: r.payer,
        contract: r.contract,
        maintainer: r.maintainer,
        token: r.token,
        if_slashed: SLASH_NOTICE,
        transaction_hash: r.hash,
        explorer_url: r.explorerUrl,
      };
    } catch (e) {
      // Only an unknown outcome keeps the reservation; in every other case the deposit cannot have moved.
      if (!(e instanceof TransactionError && e.status === "UNKNOWN")) await release().catch(() => {});
      throw e;
    }
  } catch (e) {
    return failure(e);
  }
}

export async function checkBondTool(deps: AgentToolDeps, args: { repo: string; github_login: string; nonce: string }): Promise<ToolReply> {
  try {
    const { client } = deps;
    const repo = canonicalRepo(args.repo);
    const login = validateLogin(args.github_login);
    const nonce = validateNonce(args.nonce);
    const { file } = await repoPolicy(deps, repo);
    const c = await client.checkBond(repo, login, nonce, file.maintainer);
    return {
      ok: true,
      bond_id: c.bondId,
      found: c.found,
      valid: c.valid,
      label: c.label,
      problems: c.problems,
      ...(c.bond ? { bond: serializeBond(c.bond, client.passphrase) } : {}),
      ...(c.bond?.status === "Open" || c.bond?.status === "Slashed" ? { if_slashed: SLASH_NOTICE } : {}),
    };
  } catch (e) {
    return failure(e);
  }
}
