import { z } from "zod";
import { formatAmount, parseAmount, resolveCap, enforceCap } from "./amount.js";
import type { BondClient } from "./client.js";
import { toBondError } from "./errors.js";
import { StrKey } from "@stellar/stellar-sdk";
import { ConfigError, ValidationError } from "./errors.js";
import { canonicalRepo, validateLogin, validateNonce } from "./id.js";
import type { Signer } from "./keys.js";
import { serializeBond, serializeRepo } from "./serialize.js";

/** Input schemas shared by the MCP server and its tests. */
export const repoField = z.string().min(3).max(100).describe('GitHub repository as "owner/name". It is lowercased before use, because the contract only stores lowercase names.');
export const maintainerField = z
  .string()
  .optional()
  .describe("Stellar address (G...) of the maintainer the repo's rules are registered under; take it from the repo's .github/submission-bond.json. Optional only if the server has BOND_MAINTAINER set; if both are set they must match.");
export const loginField = z.string().min(1).max(46).describe("GitHub login of the account that will author the issue or pull request. The bond is bound to this login.");

export const getRepoRuleInput = { repo: repoField, maintainer: maintainerField };
export const postBondInput = {
  repo: repoField,
  maintainer: maintainerField,
  github_login: loginField,
  amount: z
    .union([z.string(), z.number()])
    .optional()
    .describe('Deposit in decimal tokens, e.g. "1.5" (up to 7 decimals). Defaults to the repo minimum. Refused if above the spending cap.'),
};
export const checkBondInput = {
  repo: repoField,
  github_login: loginField,
  nonce: z.string().describe("The 32-hex-character nonce from the Bond-Nonce line."),
};

export interface ToolReply {
  ok: boolean;
  [k: string]: unknown;
}

export interface AgentToolDeps {
  client: BondClient;
  /** Loaded lazily so read-only tools work without a key. */
  getSigner: () => Signer;
  env: Record<string, string | undefined>;
}

/** Maintainer from the tool argument or BOND_MAINTAINER. A set BOND_MAINTAINER cannot be overridden by the agent. */
export function resolveMaintainer(arg: string | undefined, env: Record<string, string | undefined>): string {
  const fromEnv = env.BOND_MAINTAINER?.trim() || undefined;
  const given = arg?.trim() || undefined;
  if (fromEnv !== undefined && given !== undefined && fromEnv !== given) {
    throw new ConfigError("The maintainer argument differs from BOND_MAINTAINER; refusing to use a maintainer the operator did not configure.");
  }
  const m = given ?? fromEnv;
  if (m === undefined) throw new ValidationError("maintainer is required: pass the maintainer's G... address or set BOND_MAINTAINER.");
  if (!StrKey.isValidEd25519PublicKey(m)) throw new ValidationError(`"${m}" is not a valid maintainer address (expected G... with 56 characters).`);
  return m;
}

function failure(err: unknown): ToolReply {
  const e = toBondError(err);
  return { ok: false, error: e.name, message: e.message };
}

export async function getRepoRule(deps: AgentToolDeps, args: { repo: string; maintainer?: string | undefined }): Promise<ToolReply> {
  try {
    const repo = canonicalRepo(args.repo);
    const maintainer = resolveMaintainer(args.maintainer, deps.env);
    const r = await deps.client.getRepo(repo, maintainer);
    return {
      ok: true,
      repo,
      ...serializeRepo(r),
      note: "Amounts are in test tokens (7 decimals). The bond is refunded if the maintainer accepts or does not decide before the window ends; it goes to the maintainer only if they judge the submission spam.",
    };
  } catch (e) {
    return failure(e);
  }
}

export async function postBondTool(deps: AgentToolDeps, args: { repo: string; maintainer?: string | undefined; github_login: string; amount?: string | number | undefined }): Promise<ToolReply> {
  try {
    const repo = canonicalRepo(args.repo);
    const login = validateLogin(args.github_login);
    const maintainer = resolveMaintainer(args.maintainer, deps.env);
    const rules = await deps.client.getRepo(repo, maintainer);
    const pinnedToken = deps.env.BOND_TOKEN?.trim() || undefined;
    const cap = resolveCap(deps.env.BOND_MAX_AMOUNT, rules.minAmount);
    const amount = args.amount === undefined ? rules.minAmount : parseAmount(args.amount);
    enforceCap(amount, cap); // refuse before any key is loaded
    const signer = deps.getSigner();
    const r = await deps.client.postBond(signer, { repo, maintainer, githubLogin: login, amount, cap, expectedToken: pinnedToken });
    return {
      ok: true,
      marker: r.marker,
      instruction: `Add this exact line to the body of the issue or pull request authored by GitHub user "${login}": ${r.marker}`,
      nonce: r.nonce,
      bond_id: r.bondId,
      amount: formatAmount(r.amount),
      amount_units: r.amount.toString(),
      payer: signer.publicKey,
      maintainer,
      token: r.token,
      max_lockup_secs: r.maxTimeoutSecs.toString(),
      transaction_hash: r.hash,
      explorer_url: r.explorerUrl,
    };
  } catch (e) {
    return failure(e);
  }
}

export async function checkBondTool(deps: AgentToolDeps, args: { repo: string; github_login: string; nonce: string }): Promise<ToolReply> {
  try {
    const c = await deps.client.checkBond(canonicalRepo(args.repo), validateLogin(args.github_login), validateNonce(args.nonce));
    return {
      ok: true,
      bond_id: c.bondId,
      found: c.found,
      valid: c.valid,
      label: c.label,
      problems: c.problems,
      ...(c.bond ? { bond: serializeBond(c.bond) } : {}),
    };
  } catch (e) {
    return failure(e);
  }
}
