import { parseArgs } from "node:util";
import { TransactionError, ValidationError, toBondError } from "../errors.js";
import { txExplorerUrl } from "../explorer.js";
import { VERSION } from "../version.js";

import { COMMANDS } from "./cli-commands.js";
import { createSession, EXIT, OPTIONS, type CliContext } from "./cli-session.js";

export { EXIT, type CliContext } from "./cli-session.js";

const HELP = `arrabon - Arrabon command line (Stellar testnet only; test funds have no value)

Usage: arrabon <command> [options]

Start here:
  setup           create a testnet key file (or reuse it) and fund it with free test XLM
                  --token USDC also lets the account hold test USDC
  post            --repo owner/name --login <github-login>   lock a deposit, print the line to paste
  init            --repo owner/name [--min-amount 5] [--timeout 14d] [--token XLM|USDC]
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
  settle          --repo owner/name   settle everything you decided on GitHub, in one go: merged pull
                  requests and the label "accepted" return the deposit, the label "spam" locks it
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
  -y, --yes            post, settle, slash: do not ask for confirmation
  --json               one JSON object on stdout
  -h, --help, -v, --version

settle reads GitHub without an account, up to 60 requests an hour. Set GITHUB_TOKEN for more.
Amounts are decimal tokens with up to 7 decimals. Durations are seconds or 30m, 24h, 7d.
Secret keys are never accepted as arguments.
Exit codes: 0 ok, 1 error, 2 usage error, 3 "check" found no usable bond (none, invalid, slashed or timed out).
`;

const SECRET_FLAGS = ["--secret", "--secret-key", "--key", "--seed", "--private-key"];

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
  const command = positionals[0];

  if (v.version) {
    ctx.stdout(`arrabon ${VERSION}\n`);
    return EXIT.OK;
  }
  if (v.help || !command || command === "help") {
    ctx.stdout(HELP);
    return v.help || command === "help" ? EXIT.OK : EXIT.USAGE;
  }

  try {
    const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
    if (!run) throw new ValidationError(`Unknown command "${command}".`);
    return await run(createSession(ctx, command, v, positionals));
  } catch (e) {
    return fail(e);
  }
}
