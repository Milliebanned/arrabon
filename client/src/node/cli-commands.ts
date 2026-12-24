import { formatAmount, formatDuration, parseAmount, parseDuration, resolveCap } from "../amount.js";
import { SLASH_NOTICE, TESTNET } from "../constants.js";
import { ConfigError, ContractError, ValidationError, toBondError } from "../errors.js";
import { canonicalRepo, validateBondId, validateLogin, validateNonce } from "../id.js";
import { serializeBond, serializeRepo } from "../serialize.js";
import { describeAmount, parseToken, tokenSymbol } from "../tokens.js";
import type { TxResult } from "../types.js";
import { defaultKeyFile, loadOrCreateKeyFile } from "./keys.js";
import { AGENT_MAX_FEE_XLM, agentSetup, checkProjectFolder, commandName, GUIDE_URL, writeProjectFiles } from "./onboard.js";
import { ensureFunded } from "../funding.js";
import { dirname, join } from "node:path";

import { EXIT, need, stringifyBig, type Session } from "./cli-session.js";
import { planSettlements, type Settlement } from "./settle.js";

type Command = (s: Session) => Promise<number>;

const init: Command = async (session) => {
  const { ctx, v, dryRun, warn, out, noExtra, client, review, txLines, timeoutArg } = session;
  noExtra();
  if (dryRun) throw new ValidationError("init has no --dry-run. Use register --dry-run to preview the transaction.");
  const repo = canonicalRepo(need(v.repo ?? v.github, "--repo"));
  const minAmount = parseAmount(v["min-amount"] ?? "5");
  const timeoutSecs = timeoutArg(v.timeout ?? "14d");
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
      `time limit:  ${formatDuration(rules.timeoutSecs)} to decide`,
      `your key:    ${path} (keep a copy: only this key can accept work or mark spam, and nobody can replace it)`,
      ...(tx ? txLines(tx) : []),
      "",
      "Files written:",
      ...files.map((f) => `  ${f}`),
      "",
      "Next:",
      '  1. git add .github && git commit -m "Add Arrabon" && git push',
      `  2. Allow the pull request check on GitHub: ${GUIDE_URL}#allow`,
      `  3. When deposits arrive, merge the pull request or add the label "accepted" or "spam". Then run: ${commandName()} settle --repo ${repo}`,
    ],
    { repo, maintainer: s.publicKey, token, minAmount: rules.minAmount, timeoutSecs: rules.timeoutSecs, alreadyRegistered: already, files, keyFile: path, ...(tx ?? {}) },
  );
  return EXIT.OK;
};

const agent: Command = async (session) => {
  const { ctx, v, warn, out, noExtra, client, ready } = session;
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
      `Most it may pay in network fees each time: ${AGENT_MAX_FEE_XLM} XLM`,
      ...(needsUsdc ? ["", `Get free test USDC for it at ${TESTNET.usdcFaucetUrl}: choose Stellar Testnet and paste the account above.`] : []),
      "",
      "Claude Code: run this command",
      "",
      setup.claude,
      "",
      "If it says arrabon already exists, run this first: claude mcp remove arrabon --scope user",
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
};

const setup: Command = async (session) => {
  const { ctx, v, json, warn, out, noExtra, client, ready } = session;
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
};

const register: Command = async (session) => {
  const { v, out, noExtra, client, signer, review, rulesArgs, txLines } = session;
  noExtra();
  const repo = canonicalRepo(need(v.repo ?? v.github, "--repo"));
  const rules = rulesArgs();
  const c = client();
  const token = parseToken(v.token ?? "XLM", c.passphrase);
  const s = signer();
  const r = await c.registerRepo(s, { repo, token, ...rules }, review);
  out([`${r.dryRun ? "would register" : "registered"} ${repo}`, `maintainer:  ${s.publicKey}`, `minimum:     ${describeAmount(rules.minAmount, token, c.passphrase)}`, ...txLines(r)], { repo, maintainer: s.publicKey, token, ...rules, ...r });
  return EXIT.OK;
};

const updateRepo: Command = async (session) => {
  const { v, out, noExtra, client, signer, review, rulesArgs, txLines } = session;
  noExtra();
  const repo = canonicalRepo(need(v.repo ?? v.github, "--repo"));
  const rules = rulesArgs();
  const s = signer();
  const r = await client().updateRepo(s, { repo, ...rules, active: !v.inactive }, review);
  out([`${r.dryRun ? "would update" : "updated"} ${repo}`, ...txLines(r)], { repo, ...rules, active: !v.inactive, ...r });
  return EXIT.OK;
};

const status: Command = async (session) => {
  const { positionals, out, noExtra, client, target } = session;
  noExtra(2);
  const t = await target(positionals[1]);
  const c = client();
  const [r, record] = await Promise.all([c.getRepo(t.repo, t.maintainer), c.getRecord(t.repo, t.maintainer)]);
  const tokenDiffers = t.file !== undefined && t.file.token !== r.token;
  out(
    [
      `repo:        ${t.repo}`,
      `minimum:     ${describeAmount(r.minAmount, r.token, c.passphrase)}`,
      `time limit:  ${formatDuration(BigInt(r.timeoutSecs))}`,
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
};

const post: Command = async (session) => {
  const { ctx, v, dryRun, warn, out, noExtra, client, signer, target, fee, confirmed, txLines } = session;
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
          `locked for:  up to ${formatDuration(BigInt(p.windowSecs))} (you accept at most ${formatDuration(BigInt(p.maxTimeoutSecs))})`,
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
};

const check: Command = async (session) => {
  const { v, out, noExtra, client, target } = session;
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
};

async function decideOne(session: Session, command: "accept" | "slash" | "claim-timeout"): Promise<number> {
  const { out, bondIdArg, client, signer, review, slashReview, txLines } = session;
  const id = bondIdArg();
  const c = client();
  const s = signer();
  const r = command === "accept" ? await c.accept(s, id, review) : command === "slash" ? await c.slash(s, id, slashReview) : await c.claimTimeout(s, id, review);
  const what = { accept: "accepted: deposit refunded to the payer", slash: "slashed: deposit locked in the contract for good, nobody receives it", "claim-timeout": "timed out: deposit refunded to the payer" }[command];
  out([`bond ${id}`, `${r.dryRun ? "would be " : ""}${what}`, ...txLines(r)], { bondId: id, ...r });
  return EXIT.OK;
}

const bump: Command = async (session) => {
  const { v, out, noExtra, client, signer, target, review, txLines } = session;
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
};

const settle: Command = async (session) => {
  const { ctx, json, dryRun, warn, out, noExtra, client, signer, target, confirmed } = session;
  noExtra();
  const s = signer();
  const t = await target();
  const c = client();
  if (s.publicKey !== t.maintainer) throw new ConfigError(`This key is ${s.publicKey}, but ${t.repo} is decided by ${t.maintainer}. Use that key.`);
  const { ready, skipped } = await planSettlements(c, t.repo, t.maintainer, { fetch: ctx.fetch, token: ctx.env.GITHUB_TOKEN });
  const line = (x: Settlement) => `  #${x.number}: ${x.decision === "accept" ? "return" : "lock for good"} ${describeAmount(x.amount, x.token, c.passphrase)} (${x.why})`;
  const report = ready.map((x) => ({ number: x.number, decision: x.decision, why: x.why, bondId: x.bondId, amount: x.amount }));
  for (const x of skipped) warn(`skipped #${x.number}: ${x.why}`);
  if (ready.length === 0 || dryRun) {
    out(ready.length === 0 ? ["Nothing to settle. Merge a pull request, or add the label \"accepted\" or \"spam\", then run this again."] : ["dry run: this would", ...ready.map(line)], { repo: t.repo, dryRun, settled: [], planned: report, skipped });
    return EXIT.OK;
  }
  warn(["This will:", ...ready.map(line)].join("\n"));
  if (ready.some((x) => x.decision === "slash")) warn("A deposit that is locked for good can never be paid back to anyone.");
  await confirmed(`Settle ${ready.length === 1 ? "this deposit" : `these ${ready.length} deposits`}? [y/N] `);

  const settled: object[] = [];
  const failed: { number: number; error: string }[] = [];
  for (const [i, x] of ready.entries()) {
    try {
      const r = x.decision === "accept" ? await c.accept(s, x.bondId) : await c.slash(s, x.bondId);
      settled.push({ ...report[i], hash: r.hash, explorerUrl: r.explorerUrl });
      if (!json) ctx.stdout(`#${x.number}: ${x.decision === "accept" ? "deposit returned" : "marked as spam, deposit locked for good"}\n  ${r.explorerUrl}\n`);
    } catch (e) {
      failed.push({ number: x.number, error: toBondError(e).message });
      warn(`#${x.number}: ${toBondError(e).message}`);
    }
  }
  if (json) ctx.stdout(JSON.stringify({ ok: failed.length === 0, command: "settle", repo: t.repo, settled, failed, skipped }, stringifyBig) + "\n");
  else ctx.stdout(`${settled.length} settled${failed.length > 0 ? `, ${failed.length} failed; run this again to retry them` : ""}. The bot updates the labels on its next check.\n`);
  return failed.length === 0 ? EXIT.OK : EXIT.FAILURE;
};

export const COMMANDS: Record<string, Command> = {
  init,
  agent,
  setup,
  register,
  "update-repo": updateRepo,
  settle,
  status,
  post,
  check,
  accept: (s) => decideOne(s, "accept"),
  slash: (s) => decideOne(s, "slash"),
  "claim-timeout": (s) => decideOne(s, "claim-timeout"),
  bump,
};
