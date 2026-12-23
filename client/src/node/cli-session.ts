import type { parseArgs } from "node:util";
import { StrKey } from "@stellar/stellar-sdk";
import { formatAmount, parseAmount, parseDuration } from "../amount.js";
import type { BondClient, WriteCallOptions } from "../client.js";
import type { ConfigInput, Env } from "../config.js";
import { MAX_TIMEOUT_SECS, MIN_TIMEOUT_SECS, OFFICIAL_CONTRACT_ID } from "../constants.js";
import { BondError, ValidationError } from "../errors.js";
import { assertTrustedContract, fetchRepoConfigFile, type FetchLike } from "../github.js";
import { canonicalRepo, validateBondId } from "../id.js";
import { publicKeyOnly, type Signer } from "../signer.js";
import { nativeTokenId, parseToken, tokenSymbol } from "../tokens.js";
import type { RepoConfigFile, TxResult } from "../types.js";
import { loadRepoConfigFile } from "./config-file.js";
import { defaultKeyFile, loadSigner } from "./keys.js";
import { ensureFunded } from "../funding.js";

export const EXIT = { OK: 0, FAILURE: 1, USAGE: 2, NEGATIVE: 3 } as const;

export interface CliContext {
  env: Env;
  stdout(text: string): void;
  stderr(text: string): void;
  makeClient(input: ConfigInput): BondClient;
  /** Load the signing key. Defaults to loadSigner. */
  makeSigner?(src: { keyFile?: string | undefined }): Signer;
  /** Ask a yes/no question. Absent when nobody is at the terminal. */
  confirm?(question: string): Promise<boolean>;
  fetch?: FetchLike;
  /** Default key file; injectable for tests. */
  keyFile?: string;
  /** Folder "init" writes to; the current one by default. */
  cwd?: string;
}

export const OPTIONS = {
  repo: { type: "string" },
  github: { type: "string" },
  login: { type: "string" },
  nonce: { type: "string" },
  amount: { type: "string" },
  token: { type: "string" },
  "min-amount": { type: "string" },
  "max-amount": { type: "string" },
  timeout: { type: "string" },
  bond: { type: "string" },
  maintainer: { type: "string" },
  config: { type: "string" },
  "max-lockup": { type: "string" },
  "max-fee": { type: "string" },
  "public-key": { type: "string" },
  inactive: { type: "boolean" },
  yes: { type: "boolean", short: "y" },
  contract: { type: "string" },
  "rpc-url": { type: "string" },
  network: { type: "string" },
  "key-file": { type: "string" },
  json: { type: "boolean" },
  "dry-run": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

export type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true; strict: true }>>["values"];

export function need(v: string | undefined, flag: string): string {
  if (v === undefined || v === "") throw new ValidationError(`Missing required option ${flag}.`);
  return v;
}

export const stringifyBig = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

/** Where the rules' maintainer came from; `file` is set when a config file vouches for the token too. */
interface Target {
  repo: string;
  maintainer: string;
  file?: RepoConfigFile | undefined;
}

/** Everything a command shares with the others: its options, output, the client, the key and the repo it is about. */
export function createSession(ctx: CliContext, command: string, v: Values, positionals: string[]) {
  const json = v.json === true;
  const dryRun = v["dry-run"] === true;

  const warn = (m: string) => ctx.stderr(m + "\n");
  const out = (human: string[], data: object) => ctx.stdout(json ? JSON.stringify({ ok: true, command, ...data }, stringifyBig) + "\n" : human.join("\n") + "\n");
  const noExtra = (max = 1) => {
    if (positionals.length > max) throw new ValidationError(`Unexpected argument "${positionals[max]}".`);
  };
  const bondIdArg = (): string => {
    if (positionals.length !== 2 || !positionals[1]) throw new ValidationError(`Usage: arrabon ${command} <bond-id>`);
    return validateBondId(positionals[1]);
  };
  const accountArg = (value: string, name: string): string => {
    if (!StrKey.isValidEd25519PublicKey(value)) throw new ValidationError(`${name} is not a valid G... address.`);
    return value;
  };

  let cached: BondClient | undefined;
  const client = (): BondClient => {
    if (cached) return cached;
    cached = ctx.makeClient({ contract: v.contract, rpcUrl: v["rpc-url"], network: v.network, maxFee: v["max-fee"] });
    if (cached.contractId !== OFFICIAL_CONTRACT_ID) warn(`warning: using contract ${cached.contractId}, not the official one (${OFFICIAL_CONTRACT_ID}).`);
    return cached;
  };
  const signer = (): Signer => {
    const pk = v["public-key"];
    if (pk !== undefined) {
      if (!dryRun) throw new ValidationError("--public-key only works with --dry-run; signing needs a key.");
      return publicKeyOnly(accountArg(pk, "--public-key"));
    }
    if (ctx.makeSigner) return ctx.makeSigner({ keyFile: v["key-file"] });
    return loadSigner({ keyFile: v["key-file"], env: ctx.env, fallbackKeyFile: ctx.keyFile ?? defaultKeyFile(), warn });
  };

  /** Resolve repo and maintainer: --config file, then an explicit maintainer, then the repo's own file on GitHub. */
  const target = async (positional?: string): Promise<Target> => {
    const named = [positional, v.repo, v.github].filter((r): r is string => r !== undefined).map(canonicalRepo);
    if (new Set(named).size > 1) throw new ValidationError(`Different repositories were given: ${[...new Set(named)].join(", ")}.`);
    if (v.config !== undefined && v.github !== undefined) throw new ValidationError("Use --config or --github, not both.");
    const flag = v.maintainer !== undefined ? accountArg(v.maintainer, "--maintainer") : undefined;
    const envMaintainer = v.github === undefined ? ctx.env.BOND_MAINTAINER?.trim() || undefined : undefined;

    let file: RepoConfigFile | undefined;
    if (v.config !== undefined) file = loadRepoConfigFile(v.config);
    const repo = named[0] ?? file?.repo;
    if (repo === undefined) throw new ValidationError("Missing repository: pass --repo owner/name or --config <path>.");
    if (file && file.repo !== repo) throw new ValidationError(`${repo} does not match the repo in ${v.config} (${file.repo}).`);
    if (!file) {
      const own = v.github === undefined ? (flag ?? (envMaintainer !== undefined ? accountArg(envMaintainer, "BOND_MAINTAINER") : undefined)) : undefined;
      if (own !== undefined) return { repo, maintainer: own };
      file = await fetchRepoConfigFile(repo, ctx.fetch);
    }
    if (flag !== undefined && flag !== file.maintainer) throw new ValidationError(`--maintainer ${flag} differs from the maintainer in the repo's file (${file.maintainer}).`);
    assertTrustedContract(file, client().contractId);
    return { repo, maintainer: file.maintainer, file };
  };

  const fee = (stroops: bigint) => `${formatAmount(stroops)} XLM`;
  /** Every signing command shows what it calls and what it can cost before it signs. */
  const review: WriteCallOptions = {
    dryRun,
    onReview: (r) => warn([`contract:    ${r.contract}`, `function:    ${r.method}`, `max fee:     ${fee(r.maxFeeStroops)}`].join("\n")),
  };
  const confirmed = async (question: string): Promise<void> => {
    if (dryRun || v.yes || json) return;
    if (!ctx.confirm) throw new ValidationError("Nobody is at the terminal to confirm this. Add --yes to go ahead, or --dry-run to preview it. Nothing was signed.");
    if (!(await ctx.confirm(question))) throw new BondError("Cancelled", "Cancelled; nothing was signed.");
  };
  const slashReview: WriteCallOptions = {
    dryRun,
    onReview: async (r) => {
      await review.onReview?.(r);
      warn("warning:     This marks the bond as spam. The deposit is locked in the contract for good. Nobody receives it. This cannot be undone.");
      await confirmed("Slash this bond for good? [y/N] ");
    },
  };
  const txLines = (r: TxResult): string[] =>
    r.dryRun ? ["dry run: every check passed, nothing was signed or sent"] : r.hash ? [`transaction: ${r.hash}`, `explorer:    ${r.explorerUrl}`] : [];
  const timeoutArg = (text: string): bigint => {
    const secs = parseDuration(text);
    if (secs < MIN_TIMEOUT_SECS || secs > MAX_TIMEOUT_SECS) throw new ValidationError("--timeout must be between 60 seconds and 30 days.");
    return secs;
  };
  const rulesArgs = () => {
    const minAmount = parseAmount(need(v["min-amount"], "--min-amount"));
    return { minAmount, timeoutSecs: timeoutArg(need(v.timeout, "--timeout")) };
  };

  /** Fund an account with test XLM and, if another token was asked for, let it hold that token. */
  const ready = async (c: BondClient, s: Signer) => {
    const token = parseToken(v.token ?? "XLM", c.passphrase);
    const { account, funded } = await ensureFunded(c, s.publicKey, { fetch: ctx.fetch });
    let tokenBalance: bigint | undefined;
    if (token !== nativeTokenId(c.passphrase)) {
      const held = await c.tokenBalance(s.publicKey, token);
      if (held === null) await c.trustToken(s, token, review);
      tokenBalance = held ?? 0n;
    }
    return { account, funded, token, tokenBalance, needsUsdc: tokenBalance === 0n && tokenSymbol(token, c.passphrase) === "USDC" };
  };

  return { ctx, v, positionals, json, dryRun, warn, out, noExtra, bondIdArg, client, signer, target, fee, review, slashReview, confirmed, txLines, timeoutArg, rulesArgs, ready };
}

export type Session = ReturnType<typeof createSession>;
