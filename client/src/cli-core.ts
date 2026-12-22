import { parseArgs } from "node:util";
import { formatAmount, parseAmount, parseDuration, resolveCap } from "./amount.js";
import { BondClient } from "./client.js";
import { MAX_TIMEOUT_SECS, MIN_TIMEOUT_SECS } from "./constants.js";
import { ConfigError, TransactionError, ValidationError, toBondError } from "./errors.js";
import { txExplorerUrl } from "./explorer.js";
import { StrKey } from "@stellar/stellar-sdk";
import { canonicalRepo, validateBondId, validateLogin, validateNonce } from "./id.js";
import { loadRepoConfigFile } from "./repofile.js";
import type { RepoConfigFile } from "./types.js";
import { loadSigner, type Signer } from "./keys.js";
import { serializeBond, serializeRepo } from "./serialize.js";
import type { TxResult } from "./types.js";

export const EXIT = { OK: 0, FAILURE: 1, USAGE: 2, NEGATIVE: 3 } as const;

export interface CliContext {
  env: Record<string, string | undefined>;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Build a client from the resolved connection flags. Injected so tests never touch the network. */
  makeClient(input: { contract?: string | undefined; rpcUrl?: string | undefined; network?: string | undefined }): BondClient;
  /** Load the signing key. Defaults to loadSigner. */
  makeSigner?(src: { keyFile?: string | undefined }): Signer;
}

const HELP = `bondctl - Submission Bond command line (Stellar testnet, test funds only)

Usage: bondctl <command> [options]

Commands:
  register        --repo owner/name --token C... --min-amount 10 --timeout 7d
  update-repo     --repo owner/name --min-amount 10 --timeout 7d [--inactive]
  status <repo>   show a repo's rules (needs the maintainer, see below)
  post            --repo owner/name --login <github-login> [--amount 10] [--max-lockup 7d]
  check           --repo owner/name --login <github-login> --nonce <32 hex>
  accept <bond-id>          maintainer refunds the payer
  slash <bond-id>           maintainer takes the deposit
  claim-timeout <bond-id>   anyone: refund the payer after the deadline
  bump            --repo owner/name [maintainer] | --bond <bond-id>   extend storage lifetime

Options:
  --maintainer <G...>  maintainer the repo's rules are registered under (env BOND_MAINTAINER)
  --config <path>      a repo's .github/submission-bond.json: supplies repo, maintainer, token, contract
  --max-lockup <dur>   post: longest lock-up you accept (default: the repo's window just read)
  --contract <C...>    contract id (env BOND_CONTRACT)
  --rpc-url <url>      Soroban RPC (env BOND_RPC_URL, default testnet)
  --network testnet    (env BOND_NETWORK)
  --key-file <path>    file holding the secret key; otherwise env BOND_SECRET_KEY
  --json               machine-readable output
  --dry-run            simulate only; nothing is submitted
  -h, --help, -v, --version

Rules are keyed by (repo, maintainer); repo names are lowercase owner/name.
post reads the repo's token and window first, prints them, then signs post_bond pinning
that token and window; the signing key pays the fee and the deposit.
Amounts are decimal tokens with up to 7 decimals (1.5 = 15000000 units).
The secret key is read only from BOND_SECRET_KEY or --key-file, never from an argument.
Exit codes: 0 ok, 1 error, 2 usage error, 3 check negative (no/invalid/slashed bond).
`;

const OPTIONS = {
  repo: { type: "string" },
  login: { type: "string" },
  nonce: { type: "string" },
  amount: { type: "string" },
  token: { type: "string" },
  "min-amount": { type: "string" },
  timeout: { type: "string" },
  bond: { type: "string" },
  maintainer: { type: "string" },
  config: { type: "string" },
  "max-lockup": { type: "string" },
  inactive: { type: "boolean" },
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

function txLines(r: TxResult): string[] {
  if (r.dryRun) return [`dry run: simulation succeeded, nothing was submitted${r.minResourceFee ? ` (resource fee ${r.minResourceFee} stroops)` : ""}`];
  return [`transaction: ${r.hash}`, `explorer:    ${r.explorerUrl ?? (r.hash ? txExplorerUrl(r.hash) : "")}`];
}

/** Runs the CLI and returns the process exit code. Never throws. */
export async function runCli(argv: string[], ctx: CliContext): Promise<number> {
  const wantsJson = argv.includes("--json");
  const fail = (err: unknown, usage = false): number => {
    const e = toBondError(err);
    if (wantsJson) {
      ctx.stdout(JSON.stringify({ ok: false, error: { name: e.name, message: e.message, ...("code" in e ? { code: (e as { code: number }).code } : {}), ...(e instanceof TransactionError && e.hash ? { hash: e.hash, explorerUrl: txExplorerUrl(e.hash) } : {}) } }) + "\n");
    } else {
      ctx.stderr(`error: ${e.message}\n`);
      if (e instanceof TransactionError && e.hash) ctx.stderr(`transaction: ${e.hash}\nexplorer:    ${txExplorerUrl(e.hash)}\n`);
      if (usage) ctx.stderr("Run bondctl --help for usage.\n");
    }
    return usage ? EXIT.USAGE : EXIT.FAILURE;
  };

  for (const a of argv) {
    const flag = a.split("=")[0]!;
    if (SECRET_FLAGS.includes(flag)) {
      return fail(new ValidationError("Secret keys are never accepted as command-line arguments. Set BOND_SECRET_KEY or use --key-file <path>."), true);
    }
  }

  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true; strict: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    return fail(new ValidationError((e as Error).message), true);
  }
  const { values: v, positionals } = parsed;
  const json = v.json === true;
  const dryRun = v["dry-run"] === true;
  const command = positionals[0];

  if (v.version) {
    ctx.stdout("bondctl 0.1.0\n");
    return EXIT.OK;
  }
  if (v.help || !command || command === "help") {
    ctx.stdout(HELP);
    return v.help || command === "help" ? EXIT.OK : EXIT.USAGE;
  }

  const out = (human: string[], data: unknown) => ctx.stdout(json ? JSON.stringify({ ok: true, ...(data as object) }) + "\n" : human.join("\n") + "\n");
  const client = () => ctx.makeClient({ contract: v.contract ?? file()?.contract, rpcUrl: v["rpc-url"] ?? (ctx.env.BOND_RPC_URL ? undefined : file()?.rpcUrl), network: v.network });
  const signer = (): Signer => (ctx.makeSigner ?? ((s) => loadSigner({ keyFile: s.keyFile, env: ctx.env, warn: (m) => ctx.stderr(m + "\n") })))({ keyFile: v["key-file"] });
  let fileCache: RepoConfigFile | undefined;
  const file = (): RepoConfigFile | undefined => {
    if (v.config === undefined) return undefined;
    return (fileCache ??= loadRepoConfigFile(v.config));
  };
  const repoArg = (explicit: string | undefined): string => {
    const f = file();
    const r = explicit ?? f?.repo;
    if (r === undefined) throw new ValidationError("Missing repository: pass --repo owner/name or --config <path>.");
    const c = canonicalRepo(r);
    if (f && c !== f.repo) throw new ValidationError(`--repo ${c} does not match the repo in ${v.config} (${f.repo}).`);
    return c;
  };
  const maintainerArg = (required: boolean): string | undefined => {
    const f = file();
    const flag = v.maintainer;
    if (flag !== undefined && f && flag !== f.maintainer) throw new ValidationError(`--maintainer ${flag} differs from the maintainer in ${v.config} (${f.maintainer}).`);
    const m = flag ?? f?.maintainer ?? (ctx.env.BOND_MAINTAINER?.trim() || undefined);
    if (m === undefined) {
      if (required) throw new ValidationError("Missing maintainer: pass --maintainer G..., --config <path> or set BOND_MAINTAINER.");
      return undefined;
    }
    if (!StrKey.isValidEd25519PublicKey(m)) throw new ConfigError(`"${m}" is not a valid maintainer address (expected G... with 56 characters).`);
    return m;
  };
  const oneArg = (name: string): string => {
    if (positionals.length !== 2 || !positionals[1]) throw new ValidationError(`Usage: bondctl ${command} <${name}>`);
    return positionals[1];
  };
  const noExtra = () => {
    if (positionals.length > 1) throw new ValidationError(`Unexpected argument "${positionals[1]}".`);
  };

  try {
    switch (command) {
      case "register": {
        noExtra();
        const repo = canonicalRepo(need(v.repo, "--repo"));
        const token = need(v.token, "--token");
        const minAmount = parseAmount(need(v["min-amount"], "--min-amount"));
        const timeoutSecs = parseDuration(need(v.timeout, "--timeout"));
        if (timeoutSecs < MIN_TIMEOUT_SECS || timeoutSecs > MAX_TIMEOUT_SECS) throw new ValidationError("--timeout must be between 60 seconds and 90 days.");
        const s = signer();
        const r = await client().registerRepo(s, { repo, token, minAmount, timeoutSecs }, dryRun);
        out([`registered ${repo} (maintainer ${s.publicKey})`, ...txLines(r)], { command, repo, maintainer: s.publicKey, ...r });
        return EXIT.OK;
      }
      case "update-repo": {
        noExtra();
        const repo = canonicalRepo(need(v.repo, "--repo"));
        const minAmount = parseAmount(need(v["min-amount"], "--min-amount"));
        const timeoutSecs = parseDuration(need(v.timeout, "--timeout"));
        if (timeoutSecs < MIN_TIMEOUT_SECS || timeoutSecs > MAX_TIMEOUT_SECS) throw new ValidationError("--timeout must be between 60 seconds and 90 days.");
        const r = await client().updateRepo(signer(), { repo, minAmount, timeoutSecs, active: !v.inactive }, dryRun);
        out([`updated ${repo}`, ...txLines(r)], { command, repo, ...r });
        return EXIT.OK;
      }
      case "status": {
        const repo = repoArg(positionals[1] ?? v.repo);
        const maintainer = maintainerArg(true)!;
        const r = await client().getRepo(repo, maintainer);
        out(
          [`repo:        ${repo}`, `maintainer:  ${r.maintainer}`, `token:       ${r.token}`, `min amount:  ${formatAmount(r.minAmount)} (${r.minAmount} units)`, `window:      ${r.timeoutSecs} seconds`, `active:      ${r.active}`],
          { command, repo, config: serializeRepo(r) },
        );
        return EXIT.OK;
      }
      case "post": {
        noExtra();
        const repo = repoArg(v.repo);
        const maintainer = maintainerArg(true)!;
        const login = validateLogin(need(v.login, "--login"));
        const amount = v.amount !== undefined ? parseAmount(v.amount) : undefined;
        const nonce = v.nonce !== undefined ? validateNonce(v.nonce) : undefined;
        const maxLockupSecs = v["max-lockup"] !== undefined ? parseDuration(v["max-lockup"]) : undefined;
        const capEnv = ctx.env.BOND_MAX_AMOUNT;
        const cap = capEnv !== undefined && capEnv.trim() !== "" ? resolveCap(capEnv, 0n) : undefined;
        const s = signer();
        const r = await client().postBond(s, {
          repo, maintainer, githubLogin: login, amount, nonce, cap, dryRun, maxLockupSecs, expectedToken: file()?.token,
          onPrepared: (p) => {
            if (json) return;
            ctx.stderr(
              [
                `repo:        ${repo}`,
                `maintainer:  ${p.maintainer}`,
                `token:       ${p.token}`,
                `payer:       ${s.publicKey} (signs and pays)`,
                `amount:      ${formatAmount(p.amount)}`,
                `lock-up:     window ${p.windowSecs}s, you accept at most ${p.maxTimeoutSecs}s`,
                dryRun ? "simulating only" : `submitting; keep this line in case confirmation is slow: ${p.marker}`,
              ].join("\n") + "\n",
            );
          },
        });
        out(
          [
            ...(r.dryRun ? ["dry run: this is the bond that WOULD be posted"] : [`bond posted by ${s.publicKey}`]),
            `amount:  ${formatAmount(r.amount)} (test token ${r.token})`,
            `bond id: ${r.bondId}`,
            ...txLines(r),
            "",
            ...(r.dryRun ? ["Nothing was posted, so this nonce is not backed by a bond: " + r.marker] : ["Paste this line into your issue or pull request:", r.marker]),
          ],
          { command, repo, maintainer, token: r.token, login, payer: s.publicKey, amount: r.amount.toString(), maxTimeoutSecs: r.maxTimeoutSecs.toString(), nonce: r.nonce, bondId: r.bondId, marker: r.marker, dryRun: r.dryRun, hash: r.hash, explorerUrl: r.explorerUrl, ledger: r.ledger },
        );
        return EXIT.OK;
      }
      case "check": {
        noExtra();
        const repo = repoArg(v.repo);
        const login = validateLogin(need(v.login, "--login"));
        const nonce = validateNonce(need(v.nonce, "--nonce"));
        const c = await client().checkBond(repo, login, nonce, maintainerArg(false));
        const human = [`bond id: ${c.bondId}`, `label:   ${c.label}`];
        if (c.bond) human.push(`status:  ${c.bond.status}`, `amount:  ${formatAmount(c.bond.amount)}`, `deadline: ${new Date(Number(c.bond.deadline) * 1000).toISOString()}`);
        for (const p of c.problems) human.push(`problem: ${p}`);
        human.push("note: reuse of a nonce by an earlier issue/PR is checked by the GitHub Action, not here.");
        out(human, { command, bondId: c.bondId, found: c.found, valid: c.valid, label: c.label, problems: c.problems, ...(c.bond ? { bond: serializeBond(c.bond) } : {}) });
        const ok = c.valid && (c.bond?.status === "Open" || c.bond?.status === "Accepted");
        return ok ? EXIT.OK : EXIT.NEGATIVE;
      }
      case "accept":
      case "slash":
      case "claim-timeout": {
        const id = validateBondId(oneArg("bond-id"));
        const c = client();
        const s = signer();
        const r = command === "accept" ? await c.accept(s, id, dryRun) : command === "slash" ? await c.slash(s, id, dryRun) : await c.claimTimeout(s, id, dryRun);
        const verb = { accept: "accepted (deposit refunded to payer)", slash: "slashed (deposit sent to maintainer)", "claim-timeout": "timeout claimed (deposit refunded to payer)" }[command];
        out([`bond ${id} ${r.dryRun ? "would be " : ""}${verb}`, ...txLines(r)], { command, bondId: id, ...r });
        return EXIT.OK;
      }
      case "bump": {
        noExtra();
        if ((v.repo === undefined) === (v.bond === undefined)) throw new ValidationError("bump needs exactly one of --repo or --bond.");
        const c = client();
        const s = signer();
        const r = v.repo !== undefined ? await c.bumpRepo(s, canonicalRepo(v.repo), maintainerArg(true)!, dryRun) : await c.bumpBond(s, validateBondId(v.bond!), dryRun);
        out([`storage lifetime extended`, ...txLines(r)], { command, ...r });
        return EXIT.OK;
      }
      default:
        return fail(new ValidationError(`Unknown command "${command}".`), true);
    }
  } catch (e) {
    const be = toBondError(e);
    return fail(be, be instanceof ValidationError);
  }
}

