import { parseArgs } from "node:util";
import { StrKey } from "@stellar/stellar-sdk";
import { formatAmount, parseAmount, parseDuration, resolveCap } from "../amount.js";
import type { BondClient, WriteCallOptions } from "../client.js";
import type { ConfigInput, Env } from "../config.js";
import { MAX_TIMEOUT_SECS, MIN_TIMEOUT_SECS, OFFICIAL_CONTRACT_ID, SLASH_NOTICE, TESTNET } from "../constants.js";
import { BondError, ConfigError, ContractError, TransactionError, ValidationError, toBondError } from "../errors.js";
import { txExplorerUrl } from "../explorer.js";
import { assertTrustedContract, fetchRepoConfigFile, type FetchLike } from "../github.js";
import { canonicalRepo, validateBondId, validateLogin, validateNonce } from "../id.js";
import { serializeBond, serializeRepo } from "../serialize.js";
import { publicKeyOnly, type Signer } from "../signer.js";
import { describeAmount, nativeTokenId, parseToken, tokenSymbol } from "../tokens.js";
import type { RepoConfigFile, TxResult } from "../types.js";
import { VERSION } from "../version.js";
import { loadRepoConfigFile } from "./config-file.js";
import { defaultKeyFile, loadOrCreateKeyFile, loadSigner } from "./keys.js";
import { agentSetup, checkProjectFolder, GUIDE_URL, writeProjectFiles } from "./onboard.js";
import { ensureFunded } from "../funding.js";
import { dirname, join } from "node:path";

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

const HELP = `arrabon - Arrabon command line (Stellar testnet only; test funds have no value)

Usage: arrabon <command> [options]

Start here:
  setup           create a testnet key file (or reuse it) and fund it with free test XLM
                  --token USDC also lets the account hold test USDC
  post            --repo owner/name --login <github-login>   lock a deposit, print the line to paste
  init            --repo owner/name [--min-amount 5] [--timeout 3d] [--token XLM|USDC]
                  set up your own project: run it in the project's folder
  agent           [--max-amount 10] [--token XLM|USDC]
                  give an AI agent its own test account and spending limit

Guide: https://milliebanned.github.io/arrabon/docs/

Submitters:
  status <repo>             show a repo's rules
  check                     --repo owner/name --login <github-login> --nonce <32 hex>
  claim-timeout <bond-id>   refund the payer after the deadline (anyone may call it)

Maintainers:
  register        --repo owner/name --min-amount 10 --timeout 14d [--token XLM|USDC|C...]
  update-repo     --repo owner/name --min-amount 10 --timeout 14d [--inactive]
  accept <bond-id>          refund the payer
  slash <bond-id>           mark it as spam: the deposit is locked in the contract for good.
                            Nobody receives it. This cannot be undone.
  bump            --repo owner/name | --bond <bond-id>   extend storage lifetime

Finding a repo's rules (post, status, check, bump):
  By default they come from .github/arrabon.json on the repo's default branch on GitHub.
  --github <owner/name>  same as --repo, and ignores BOND_MAINTAINER
  --config <path>        use a local copy of that file
  --maintainer <G...>    name the maintainer yourself (or set BOND_MAINTAINER)

Options for post:
  --amount <n>         default: the repo's minimum
  --nonce <32 hex>     retry an earlier attempt without risking a second deposit
  --max-lockup <dur>   longest lock-up you accept (default: the repo's current window)
  --public-key <G...>  with --dry-run: preview without a key

Other options:
  --key-file <path>    otherwise BOND_SECRET_KEY, BOND_KEY_FILE, then the key made by "setup"
  --max-fee <xlm>      refuse to sign above this network fee (env BOND_MAX_FEE, default 100)
  --contract <C...>    trust a contract other than the official one (env BOND_CONTRACT)
  --rpc-url <url>      Soroban RPC (env BOND_RPC_URL)
  --dry-run            simulate and check; sign nothing
  -y, --yes            post, slash: do not ask for confirmation
  --json               one JSON object on stdout
  -h, --help, -v, --version

Amounts are decimal tokens with up to 7 decimals. Durations are seconds or 30m, 24h, 7d.
Secret keys are never accepted as arguments.
Exit codes: 0 ok, 1 error, 2 usage error, 3 "check" found no usable bond (none, invalid, slashed or timed out).
`;

const OPTIONS = {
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

const SECRET_FLAGS = ["--secret", "--secret-key", "--key", "--seed", "--private-key"];

function need(v: string | undefined, flag: string): string {
  if (v === undefined || v === "") throw new ValidationError(`Missing required option ${flag}.`);
  return v;
}

const stringifyBig = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

/** Where the rules' maintainer came from; `file` is set when a config file vouches for the token too. */
interface Target {
  repo: string;
  maintainer: string;
  file?: RepoConfigFile | undefined;
}

/** Runs the CLI and returns the process exit code. Never throws. */
export async function runCli(argv: string[], ctx: CliContext): Promise<number> {
  const wantsJson = argv.includes("--json");
  const fail = (err: unknown): number => {
    const e = toBondError(err);
    const usage = e instanceof ValidationError;
    const hash = e instanceof TransactionError ? e.hash : undefined;
    const r = e.recovery;
    if (wantsJson) {
      const error = {
        name: e.name, message: e.message,
        ...("code" in e ? { code: (e as { code: number }).code } : {}),
        ...(hash ? { status: (e as TransactionError).status, hash, explorerUrl: txExplorerUrl(hash) } : {}),
        ...(r ? { recovery: r } : {}),
      };
      ctx.stdout(JSON.stringify({ ok: false, error }) + "\n");
    } else {
      ctx.stderr(`error: ${e.message}\n`);
      if (hash) ctx.stderr(`transaction: ${hash}\nexplorer:    ${txExplorerUrl(hash)}\n`);
      if (r && r.submitted !== "no") ctx.stderr(`bond id:     ${r.bondId}\nnonce:       ${r.nonce}\n`);
      if (r) ctx.stderr(`${r.advice}\n${r.submitted === "maybe" ? `Retry with: --nonce ${r.nonce}\n` : ""}`);
      if (usage) ctx.stderr("Run arrabon --help for usage.\n");
    }
    return usage ? EXIT.USAGE : EXIT.FAILURE;
  };

  for (const a of argv) {
    if (SECRET_FLAGS.includes(a.split("=")[0]!)) {
      return fail(new ValidationError("Secret keys are never accepted as command-line arguments. Use --key-file <path>, BOND_KEY_FILE or BOND_SECRET_KEY."));
    }
  }

  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true; strict: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    return fail(new ValidationError((e as Error).message));
  }
  const { values: v, positionals } = parsed;
  const json = v.json === true;
  const dryRun = v["dry-run"] === true;
  const command = positionals[0];

  if (v.version) {
    ctx.stdout(`arrabon ${VERSION}\n`);
    return EXIT.OK;
  }
  if (v.help || !command || command === "help") {
    ctx.stdout(HELP);
    return v.help || command === "help" ? EXIT.OK : EXIT.USAGE;
  }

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
    if (!dryRun && !v.yes && !json && ctx.confirm && !(await ctx.confirm(question))) throw new BondError("Cancelled", "Cancelled; nothing was signed.");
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

  try {
    switch (command) {
      case "init": {
        noExtra();
        if (dryRun) throw new ValidationError("init has no --dry-run. Use register --dry-run to preview the transaction.");
        const repo = canonicalRepo(need(v.repo ?? v.github, "--repo"));
        const minAmount = parseAmount(v["min-amount"] ?? "5");
        const timeoutSecs = timeoutArg(v.timeout ?? "3d");
        const dir = ctx.cwd ?? process.cwd();
        checkProjectFolder(dir);
        const c = client();
        const token = parseToken(v.token ?? "XLM", c.passphrase);
        const path = v["key-file"] ?? ctx.keyFile ?? defaultKeyFile();
        const { signer: s } = loadOrCreateKeyFile(path, warn);
        await ensureFunded(c, s.publicKey, { fetch: ctx.fetch });
        let rules = await c.getRepo(repo, s.publicKey).catch((e: unknown) => {
          if (e instanceof ContractError && e.code === 2) return undefined;
          throw e;
        });
        const already = rules !== undefined;
        if (rules && rules.token !== token) throw new ConfigError(`${repo} is already registered with ${describeAmount(rules.minAmount, rules.token, c.passphrase)} as its deposit. The currency cannot be changed; pass --token for that one.`);
        let tx: TxResult | undefined;
        if (!rules) {
          tx = await c.registerRepo(s, { repo, token, minAmount, timeoutSecs }, review);
          rules = { maintainer: s.publicKey, token, minAmount, timeoutSecs, active: true };
        }
        const files = writeProjectFiles(dir, { contract: c.contractId, repo, maintainer: s.publicKey, token }, new Date());
        out(
          [
            already ? `${repo} was already registered on Stellar; its rules were left as they are.` : `${repo} is registered on Stellar.`,
            `deposit:     ${describeAmount(rules.minAmount, token, c.passphrase)}`,
            `your key:    ${path} (keep it: only this key can accept work or mark spam)`,
            ...(tx ? txLines(tx) : []),
            "",
            "Files written:",
            ...files.map((f) => `  ${f}`),
            "",
            "Next:",
            '  1. git add .github && git commit -m "Add Arrabon" && git push',
            `  2. Allow the pull request check on GitHub: ${GUIDE_URL}#allow`,
          ],
          { repo, maintainer: s.publicKey, token, minAmount: rules.minAmount, timeoutSecs: rules.timeoutSecs, alreadyRegistered: already, files, keyFile: path, ...(tx ?? {}) },
        );
        return EXIT.OK;
      }
      case "agent": {
        noExtra();
        const max = v["max-amount"] ?? "10";
        parseAmount(max);
        const path = v["key-file"] ?? join(dirname(ctx.keyFile ?? defaultKeyFile()), "agent.key");
        const { signer: s } = loadOrCreateKeyFile(path, warn);
        const c = client();
        const { token, needsUsdc } = await ready(c, s);
        const symbol = tokenSymbol(token, c.passphrase);
        const setup = agentSetup(path, max, symbol === "XLM" ? undefined : (symbol ?? token));
        out(
          [
            `Your agent's account: ${s.publicKey}`,
            `Most it may lock in one deposit: ${describeAmount(parseAmount(max), token, c.passphrase)}`,
            ...(needsUsdc ? ["", `Get free test USDC for it at ${TESTNET.usdcFaucetUrl}: choose Stellar Testnet and paste the account above.`] : []),
            "",
            "Claude Code: run this command",
            "",
            setup.claude,
            "",
            "Any other AI tool: add this to its MCP settings",
            "",
            JSON.stringify(setup.config, null, 2),
            "",
            "Then restart the tool and ask it: \"Does milliebanned/submission-bond-sandbox ask for an Arrabon deposit?\"",
          ],
          { account: s.publicKey, keyFile: path, maxAmount: max, token, ...setup },
        );
        return EXIT.OK;
      }
      case "setup": {
        noExtra();
        const path = v["key-file"] ?? ctx.keyFile ?? defaultKeyFile();
        const { signer: s, created } = loadOrCreateKeyFile(path, warn);
        if (!json) warn(`${created ? "created" : "using"} key file ${path}`);
        const c = client();
        const { account, funded, token, tokenBalance, needsUsdc } = await ready(c, s);
        out(
          [
            `account:  ${s.publicKey}`,
            `balance:  ${formatAmount(account.balance)} XLM${funded ? " (just funded by Friendbot)" : ""}`,
            ...(tokenBalance === undefined ? [] : [`          ${describeAmount(tokenBalance, token, c.passphrase)}`]),
            ...(needsUsdc ? ["", `Get free test USDC at ${TESTNET.usdcFaucetUrl}: choose Stellar Testnet and paste the account above.`] : []),
            "",
            `Next: arrabon post --repo owner/name --login <your-github-login>${v["key-file"] ? ` --key-file ${path}` : ""}`,
          ],
          { account: s.publicKey, keyFile: path, created, funded, balance: account.balance, ...(tokenBalance === undefined ? {} : { token, tokenBalance }) },
        );
        return EXIT.OK;
      }
      case "register": {
        noExtra();
        const repo = canonicalRepo(need(v.repo ?? v.github, "--repo"));
        const rules = rulesArgs();
        const c = client();
        const token = parseToken(v.token ?? "XLM", c.passphrase);
        const s = signer();
        const r = await c.registerRepo(s, { repo, token, ...rules }, review);
        out([`${r.dryRun ? "would register" : "registered"} ${repo}`, `maintainer:  ${s.publicKey}`, `minimum:     ${describeAmount(rules.minAmount, token, c.passphrase)}`, ...txLines(r)], { repo, maintainer: s.publicKey, token, ...rules, ...r });
        return EXIT.OK;
      }
      case "update-repo": {
        noExtra();
        const repo = canonicalRepo(need(v.repo ?? v.github, "--repo"));
        const rules = rulesArgs();
        const s = signer();
        const r = await client().updateRepo(s, { repo, ...rules, active: !v.inactive }, review);
        out([`${r.dryRun ? "would update" : "updated"} ${repo}`, ...txLines(r)], { repo, ...rules, active: !v.inactive, ...r });
        return EXIT.OK;
      }
      case "status": {
        noExtra(2);
        const t = await target(positionals[1]);
        const c = client();
        const [r, record] = await Promise.all([c.getRepo(t.repo, t.maintainer), c.getRecord(t.repo, t.maintainer)]);
        const tokenDiffers = t.file !== undefined && t.file.token !== r.token;
        out(
          [
            `repo:        ${t.repo}`,
            `minimum:     ${describeAmount(r.minAmount, r.token, c.passphrase)}`,
            `window:      ${r.timeoutSecs} seconds`,
            `maintainer:  ${r.maintainer}`,
            `token:       ${r.token}`,
            `active:      ${r.active}`,
            `record:      ${record.posted} posted, ${record.accepted} accepted, ${record.slashed} slashed, ${record.timedOut} timed out`,
            `if slashed:  ${SLASH_NOTICE}`,
            ...(tokenDiffers ? [`problem:     "token" in the repo's file differs from the contract; posting is refused`] : []),
          ],
          { repo: t.repo, config: serializeRepo(r, c.passphrase), record, ...(tokenDiffers ? { problem: "token mismatch" } : {}) },
        );
        return EXIT.OK;
      }
      case "post": {
        noExtra();
        const login = validateLogin(need(v.login, "--login"));
        const amount = v.amount !== undefined ? parseAmount(v.amount) : undefined;
        const nonce = v.nonce !== undefined ? validateNonce(v.nonce) : undefined;
        const maxLockupSecs = v["max-lockup"] !== undefined ? parseDuration(v["max-lockup"]) : undefined;
        const cap = resolveCap(ctx.env.BOND_MAX_AMOUNT);
        const s = signer();
        const t = await target();
        const c = client();
        const r = await c.postBond(s, {
          repo: t.repo, maintainer: t.maintainer, githubLogin: login, amount, nonce, cap, dryRun, maxLockupSecs, expectedToken: t.file?.token,
          onPrepared: async (p) => {
            // Always on stderr, also with --json: if the process is killed after this, the nonce is not lost.
            warn(
              [
                `contract:    ${p.contract}`,
                `repo:        ${p.repo}`,
                `deposit:     ${describeAmount(p.amount, p.token, c.passphrase)}`,
                `max fee:     ${fee(p.maxFeeStroops)}`,
                `locked for:  up to ${p.windowSecs} seconds (you accept at most ${p.maxTimeoutSecs})`,
                `maintainer:  ${p.maintainer}`,
                `if slashed:  ${SLASH_NOTICE}`,
                `payer:       ${p.payer}`,
                ...(dryRun ? [] : [`nonce:       ${p.nonce} (keep it: it finds or retries this bond)`]),
              ].join("\n"),
            );
            await confirmed("Sign and lock this deposit? [y/N] ");
          },
        });
        out(
          r.dryRun && !r.alreadyPosted
            ? ["dry run: every check passed, nothing was signed or sent", `would lock:  ${describeAmount(r.amount, r.token, c.passphrase)}`]
            : [
                r.alreadyPosted ? `this bond was already posted (status ${r.status}); nothing more was locked` : `bond posted: ${describeAmount(r.amount, r.token, c.passphrase)}`,
                `bond id:     ${r.bondId}`,
                ...txLines({ ...r, dryRun: false }),
                "",
                "Paste this line into the description of your issue or pull request:",
                r.marker,
              ],
          { ...r },
        );
        return EXIT.OK;
      }
      case "check": {
        noExtra();
        const login = validateLogin(need(v.login, "--login"));
        const nonce = validateNonce(need(v.nonce, "--nonce"));
        const t = await target();
        const c = client();
        const r = await c.checkBond(t.repo, login, nonce, t.maintainer);
        const human = [`bond id:  ${r.bondId}`, `label:    ${r.label}`];
        if (r.bond) human.push(`status:   ${r.bond.status}`, `amount:   ${describeAmount(r.bond.amount, r.bond.token, c.passphrase)}`, `deadline: ${new Date(Number(r.bond.deadline) * 1000).toISOString()}`);
        if (r.bond?.status === "Slashed") human.push("slashed:  the deposit is locked in the contract for good; nobody received it");
        for (const p of r.problems) human.push(`problem:  ${p}`);
        human.push("note: only the GitHub Action can tell whether an earlier issue already used this nonce.");
        out(human, { bondId: r.bondId, found: r.found, valid: r.valid, label: r.label, problems: r.problems, ...(r.bond ? { bond: serializeBond(r.bond, c.passphrase) } : {}) });
        return r.valid && (r.bond?.status === "Open" || r.bond?.status === "Accepted") ? EXIT.OK : EXIT.NEGATIVE;
      }
      case "accept":
      case "slash":
      case "claim-timeout": {
        const id = bondIdArg();
        const c = client();
        const s = signer();
        const r = command === "accept" ? await c.accept(s, id, review) : command === "slash" ? await c.slash(s, id, slashReview) : await c.claimTimeout(s, id, review);
        const what = { accept: "accepted: deposit refunded to the payer", slash: "slashed: deposit locked in the contract for good, nobody receives it", "claim-timeout": "timed out: deposit refunded to the payer" }[command];
        out([`bond ${id}`, `${r.dryRun ? "would be " : ""}${what}`, ...txLines(r)], { bondId: id, ...r });
        return EXIT.OK;
      }
      case "bump": {
        noExtra();
        if (v.bond !== undefined && (v.repo ?? v.github ?? v.config) !== undefined) throw new ValidationError("bump takes a repository or --bond, not both.");
        const s = signer();
        let r: TxResult;
        if (v.bond !== undefined) r = await client().bumpBond(s, validateBondId(v.bond), review);
        else {
          const t = await target();
          r = await client().bumpRepo(s, t.repo, t.maintainer, review);
        }
        out([`storage lifetime ${r.dryRun ? "would be " : ""}extended`, ...txLines(r)], { ...r });
        return EXIT.OK;
      }
      default:
        throw new ValidationError(`Unknown command "${command}".`);
    }
  } catch (e) {
    return fail(e);
  }
}
