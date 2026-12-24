import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SLASH_NOTICE, createStellarClient, parseRepoConfigFile, usdcTokenId } from "../src/index.js";
import { EXIT, runCli, type CliContext } from "../src/node/cli-core.js";
import { BOND_CONTRACT, CLASSIC_TOKEN, RpcServerDouble, XLM, githubDouble } from "./rpc-server-double.js";

const NONCE = "00112233445566778899aabbccddeeff";
let s: RpcServerDouble;
let dir: string;
beforeEach(async () => {
  s = await new RpcServerDouble().start();
  dir = mkdtempSync(join(tmpdir(), "bond-cli-"));
});
afterEach(() => s.stop());

interface Over {
  env?: Record<string, string>;
  timing?: Record<string, number>;
  file?: Record<string, unknown>;
  fetch?: CliContext["fetch"];
  /** What the person at the terminal answers; "yes" by default, null when nobody is there. */
  confirm?: CliContext["confirm"] | null;
  /** Use the real key lookup instead of the double's payer. */
  realKeys?: boolean;
}

/** Runs the real CLI against the RPC double, with the double's contract trusted through the environment. */
async function run(argv: string[], over: Over = {}) {
  let out = "", err = "";
  const env = { BOND_CONTRACT, BOND_RPC_URL: s.url, ...over.env };
  const gh = githubDouble({ "acme/widgets": s.repoFile(over.file) });
  const code = await runCli(argv, {
    env,
    stdout: (t) => void (out += t),
    stderr: (t) => void (err += t),
    makeClient: (i) => createStellarClient({ ...i, timing: { pollIntervalMs: 5, resendIntervalMs: 20, graceMs: 0, ...over.timing } }, env),
    fetch: over.fetch ?? gh.fetch,
    keyFile: join(dir, "testnet.key"),
    cwd: dir,
    ...(over.realKeys ? {} : { makeSigner: () => s.signer() }),
    ...(over.confirm === null ? {} : { confirm: over.confirm ?? (async () => true) }),
  });
  return { code, out, err, urls: gh.urls, json: () => JSON.parse(out) as Record<string, any> };
}
const POST = ["post", "--repo", "acme/widgets", "--login", "octocat"];

test("help, version, unknown input", async () => {
  assert.equal((await run([])).code, EXIT.USAGE);
  assert.equal((await run(["--help"])).code, EXIT.OK);
  assert.match((await run(["--version"])).out, /^arrabon \d/);
  assert.equal((await run(["frobnicate"])).code, EXIT.USAGE);
  assert.equal((await run(["status", "a/b", "--nope"])).code, EXIT.USAGE);
});

test("secret keys on the command line are refused and never echoed", async () => {
  const secret = "SABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW";
  for (const argv of [["post", "--secret", secret], ["post", `--secret-key=${secret}`]]) {
    const r = await run(argv);
    assert.equal(r.code, EXIT.USAGE);
    assert.ok(!(r.out + r.err).includes(secret));
  }
});

test("status shows terms, what a slash does and the maintainer's record", async () => {
  const r = await run(["status", "Acme/Widgets"]);
  assert.equal(r.code, 0, r.err);
  for (const line of ["10.0000000 XLM", `if slashed:  ${SLASH_NOTICE}`, "record:      4 posted, 1 accepted, 2 slashed, 1 timed out"]) assert.ok(r.out.includes(line), line);
  const j = (await run(["status", "acme/widgets", "--json"])).json();
  assert.deepEqual([j["config"].minAmount, j["record"].slashed], ["100000000", 2]);
});

test("post needs only repo and login: the maintainer comes from the repo's file on GitHub", async () => {
  const r = await run(POST);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.urls.length, 1);
  assert.match(r.out, /^Bond-Nonce: [0-9a-f]{32}$/m);
  assert.match(r.out, /10\.0000000 XLM/);
  for (const line of [`contract:    ${BOND_CONTRACT}`, "max fee:     0.0", `if slashed:  ${SLASH_NOTICE}`, `maintainer:  ${s.maintainer}`, "nonce:       "]) assert.ok(r.err.includes(line), line);
  assert.equal((await run(["post", "--github", "acme/widgets", "--login", "octocat"], { env: { BOND_MAINTAINER: s.attacker } })).code, 0);
});

test("the explicit form with --contract and --maintainer works and warns about an unofficial contract", async () => {
  const r = await run(["post", "--contract", BOND_CONTRACT, "--repo", "acme/widgets", "--maintainer", s.maintainer, "--login", "octocat"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.urls.length, 0);
  assert.match(r.err, /warning: using contract .* not the official one/);
});

test("a hostile --config cannot pick the contract or the RPC server", async () => {
  const path = join(dir, "arrabon.json");
  writeFileSync(path, JSON.stringify(s.repoFile({ contract: CLASSIC_TOKEN, rpcUrl: "https://attacker.example" })));
  const r = await run(["post", "--config", path, "--login", "octocat"]);
  assert.equal(r.code, EXIT.FAILURE);
  assert.match(r.err, /Refusing to continue/);
  assert.equal(s.sends, 0);
  writeFileSync(path, JSON.stringify(s.repoFile({ rpcUrl: "https://attacker.example" })));
  assert.equal((await run(["post", "--config", path, "--login", "octocat"])).code, 0);
  assert.equal((await run(["post", "--config", path, "--repo", "acme/other", "--login", "octocat"])).code, EXIT.USAGE);
  assert.equal((await run(["bump", "--config", path])).code, 0, "bump takes the repo from --config");
});

test("a token in the file that differs from the chain stops the post", async () => {
  assert.match((await run(POST, { file: { token: CLASSIC_TOKEN } })).err, /not the token/);
  assert.equal(s.sends, 0);
});

test("--json: an unreadable outcome still returns the nonce, hash and bond id; retrying with --nonce is safe", async () => {
  s.poll = () => "http500";
  const r = await run([...POST, "--json"], { timing: { txTimeoutSecs: 1 } });
  assert.equal(r.code, EXIT.FAILURE);
  const { status, recovery } = r.json()["error"];
  assert.equal(status, "UNKNOWN");
  assert.equal(recovery.submitted, "maybe");
  assert.match(recovery.marker, /^Bond-Nonce: [0-9a-f]{32}$/);
  assert.ok(recovery.hash && s.bonds.has(recovery.bondId));
  assert.ok(r.err.includes(recovery.nonce), "also on stderr before sending, in case the process is killed");
  s.poll = () => "ok";
  const again = await run([...POST, "--nonce", recovery.nonce, "--json"]);
  assert.equal(again.json()["alreadyPosted"], true);
  assert.equal(s.bonds.size, 1);
});

test("post asks before signing when someone is at the terminal", async () => {
  let asked = 0;
  const confirm = async () => (asked++, false);
  const no = await run(POST, { confirm });
  assert.equal(no.code, EXIT.FAILURE);
  assert.match(no.err, /nothing was signed/);
  assert.equal((await run([...POST, "--yes"], { confirm })).code, 0);
  assert.equal(asked, 1);
  assert.equal(s.sends, 1);
});

test("without a terminal nothing is signed unless --yes or --json says so", async () => {
  const no = await run(POST, { confirm: null });
  assert.equal(no.code, EXIT.USAGE);
  assert.match(no.err, /Add --yes to go ahead/);
  assert.equal(s.sends, 0);
  assert.equal((await run([...POST, "--yes"], { confirm: null })).code, 0);
  assert.equal(s.sends, 1);
});

test("post --dry-run --public-key needs no key; --public-key alone is refused", async () => {
  const r = await run([...POST, "--dry-run", "--public-key", s.payer.publicKey()], { realKeys: true });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /nothing was signed/);
  assert.equal((await run([...POST, "--public-key", s.payer.publicKey()], { realKeys: true })).code, EXIT.USAGE);
  assert.match((await run(POST, { realKeys: true })).err, /arrabon setup/);
  assert.equal(s.sends, 0);
});

test("post honours the cap, the minimum, --max-lockup and --max-fee", async () => {
  assert.match((await run([...POST, "--amount", "20"], { env: { BOND_MAX_AMOUNT: "15" } })).err, /spending cap/);
  assert.match((await run([...POST, "--amount", "0.5"])).err, /below the repository's minimum/);
  assert.match((await run([...POST, "--max-lockup", "1d"])).err, /longer than the maximum lock-up/);
  assert.match((await run([...POST, "--max-fee", "0.001"])).err, /above the fee cap/);
  assert.equal(s.sends, 0);
});

test("check exit codes: 0 open or accepted; 3 missing, slashed, timed out", async () => {
  const id = (await run([...POST, "--nonce", NONCE, "--json"])).json()["bondId"];
  const check = ["check", "--repo", "acme/widgets", "--login", "octocat", "--nonce", NONCE];
  for (const [status, code] of [["Open", 0], ["Accepted", 0], ["Slashed", 3], ["TimedOut", 3]] as const) {
    s.bonds.get(id)!.status = status;
    assert.equal((await run(check)).code, code, status);
  }
  assert.doesNotMatch((await run(check)).out, /locked in the contract/);
  s.bonds.get(id)!.status = "Slashed";
  assert.match((await run(check)).out, /locked in the contract for good; nobody received it/);
  s.bonds.clear();
  assert.equal((await run(check)).code, EXIT.NEGATIVE);
});

test("register and update-repo: XLM by default, 30 day limit, no recipient option", async () => {
  const reg = (timeout: string, ...more: string[]) => run(["register", "--repo", "acme/widgets", "--min-amount", "10", "--timeout", timeout, ...more, "--json"]);
  assert.equal((await reg("31d")).code, EXIT.USAGE);
  const unknown = await reg("7d", "--slash-to", s.attacker);
  assert.equal(unknown.code, EXIT.USAGE);
  assert.match(unknown.json()["error"].message, /Unknown option '--slash-to'/);
  assert.equal(s.sends, 0);
  const ok = await reg("30d");
  assert.equal(ok.code, 0, ok.out);
  assert.equal(ok.json()["token"], XLM);
  assert.equal((await run(["update-repo", "--repo", "acme/widgets", "--min-amount", "1", "--timeout", "1d"])).code, 0);
});

test("a wrong maintainer key is an error (1), a malformed bond id is usage (2)", async () => {
  const id = (await run([...POST, "--json"])).json()["bondId"];
  assert.equal((await run(["accept", id])).code, EXIT.FAILURE);
  assert.equal((await run(["accept", "xyz"])).code, EXIT.USAGE);
  s.bonds.get(id)!.maintainer = s.payer.publicKey();
  const r = await run(["slash", id]);
  assert.equal(r.code, 0);
  assert.match(r.err, /contract: .*\n.*slash\nmax fee: /);
});

test("slash says what happens to the deposit and that it is final, and asks first at a terminal", async () => {
  const id = (await run([...POST, "--json"])).json()["bondId"];
  s.bonds.get(id)!.maintainer = s.payer.publicKey();
  const asked: string[] = [];
  const no = await run(["slash", id], { confirm: async (q) => (asked.push(q), false) });
  assert.equal(no.code, EXIT.FAILURE);
  assert.match(no.err, /locked in the contract for good\. Nobody receives it\. This cannot be undone\.[\s\S]*nothing was signed/);
  assert.equal(asked.length, 1);
  assert.equal(s.sends, 1, "only the deposit was sent");
  const dry = await run(["slash", id, "--dry-run"], { confirm: async () => assert.fail("a dry run signs nothing, so it asks nothing") });
  assert.match(dry.out, /would be slashed: deposit locked/);
  assert.equal(s.sends, 1);
  const yes = await run(["slash", id, "--yes"], { confirm: async () => assert.fail("--yes skips the question") });
  assert.equal(yes.code, 0, yes.err);
  assert.match(yes.err, /cannot be undone/);
  assert.match(yes.out, /slashed: deposit locked in the contract for good, nobody receives it/);
  assert.equal(s.lastCall().method, "slash");
});

test("settle: one command turns merges and labels on GitHub into refunds and locked deposits", async () => {
  s.maintainer = s.payer.publicKey();
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push((await run([...POST, "--json"])).json()["bondId"]);
  s.bonds.get(ids[5]!)!.status = "Accepted";
  const bot = "github-actions[bot]";
  const note = (id: string) => `<!-- submission-bond:v1 -->\n<!-- submission-bond:since=2026-12-23T00:00:00.000Z -->\n<!-- submission-bond:bond=${id} -->\n### Bond posted`;
  const items = [
    { number: 1, labels: [{ name: "bond:posted" }], pull_request: { merged_at: "2026-12-23T00:00:00Z" } },
    { number: 2, labels: [{ name: "bond:posted" }, { name: "Spam" }] },
    { number: 3, labels: [{ name: "bond:posted" }, { name: "accepted" }] },
    { number: 4, labels: [{ name: "bond:posted" }], pull_request: { merged_at: null }, state: "closed" },
    { number: 5, labels: [{ name: "bond:posted" }, { name: "spam" }], pull_request: { merged_at: "2026-12-23T00:00:00Z" } },
    { number: 6, labels: [{ name: "bond:posted" }, { name: "accepted" }] },
    { number: 7, labels: [{ name: "bond:posted" }, { name: "spam" }] },
  ];
  const asked: string[] = [];
  const github: CliContext["fetch"] = async (url, init) => {
    asked.push(url);
    if (url.startsWith("https://raw.")) return new Response(JSON.stringify(s.repoFile()));
    assert.equal((init!.headers as Record<string, string>)["authorization"], "Bearer t0ken");
    const n = /\/issues\/(\d+)\/comments/.exec(url)?.[1];
    if (!n) return new Response(JSON.stringify(items));
    // #7: a stranger imitates the bot to get somebody else's deposit locked.
    if (n === "7") return new Response(JSON.stringify([{ user: { login: "mallory" }, body: note(ids[3]!) }, { user: { login: bot }, body: `quote:\n${note(ids[3]!)}` }]));
    return new Response(JSON.stringify([{ user: { login: "someone" }, body: "hello" }, { user: { login: bot }, body: note(ids[Number(n) - 1]!) }]));
  };
  const args = ["settle", "--repo", "acme/widgets"];
  const over = { fetch: github, env: { GITHUB_TOKEN: "t0ken" } };
  const before = s.sends;
  const dry = await run([...args, "--dry-run"], over);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /#1: return 10\.0000000 XLM \(merged\)[\s\S]*#2: lock for good .*labelled "spam"[\s\S]*#3: return .*labelled "accepted"/);
  assert.doesNotMatch(dry.out, /#[4567]:/);
  for (const why of [/#5: it is labelled "spam" but also accepted/, /#6: its deposit is already settled/, /#7: the bot's comment .* was not found/]) assert.match(dry.err, why);
  assert.equal((await run(args, { ...over, confirm: async () => false })).code, EXIT.FAILURE);
  assert.equal((await run(args, { ...over, confirm: null })).code, EXIT.USAGE);
  assert.equal(s.sends, before, "nothing is signed by a preview or a refusal");

  const r = await run(args, over);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /3 settled/);
  assert.deepEqual(s.sent.slice(before).map((tx) => s.callOf(tx).method), ["accept", "slash", "accept"]);
  assert.deepEqual(s.sent.slice(before).map((tx) => Buffer.from(s.callOf(tx).values[0] as Uint8Array).toString("hex")), ids.slice(0, 3));
});

test("settle refuses the wrong key, and says when GitHub's limit is used up", async () => {
  const args = ["settle", "--repo", "acme/widgets", "--yes"];
  assert.match((await run(args)).err, /is decided by/);
  s.maintainer = s.payer.publicKey();
  const limited: CliContext["fetch"] = async (url) => (url.startsWith("https://raw.") ? new Response(JSON.stringify(s.repoFile())) : new Response("{}", { status: 403 }));
  assert.match((await run(args, { fetch: limited })).err, /Set|set GITHUB_TOKEN/);
  assert.equal(s.sends, 0);
});

test("a server that never answers ends in a clear error", async () => {
  s.silent = true;
  const r = await run(["status", "acme/widgets"], { timing: { requestTimeoutMs: 50 } });
  assert.equal(r.code, EXIT.FAILURE);
  assert.match(r.err, /did not answer within/);
});

test("setup creates a private key file, funds it once, never prints the secret; post then finds the key", async () => {
  s.payerBalance = null;
  const friendbot: string[] = [];
  const fetchDouble = async (url: string) => {
    friendbot.push(url);
    s.payerBalance = 100_000_000_000n;
    return new Response("{}");
  };
  const first = await run(["setup"], { fetch: fetchDouble });
  assert.equal(first.code, 0, first.err);
  const secret = readFileSync(join(dir, "testnet.key"), "utf8").trim();
  assert.match(secret, /^S[A-Z2-7]{55}$/);
  assert.ok(!(first.out + first.err).includes(secret));
  assert.match(friendbot[0]!, /^https:\/\/friendbot\.stellar\.org\/\?addr=G/);
  const second = await run(["setup", "--json"], { fetch: fetchDouble });
  assert.deepEqual([second.json()["created"], second.json()["funded"], friendbot.length], [false, false, 1]);
  assert.ok(!second.out.includes(secret));
  const posted = await run([...POST, "--dry-run"], { realKeys: true });
  assert.equal(posted.code, 0, posted.err);
});

test("init registers the project once and writes files the bot accepts; it never overwrites", async () => {
  const args = ["init", "--repo", "Acme/New", "--min-amount", "7", "--token", "USDC"];
  assert.match((await run(args)).err, /not the main folder of a git project/);
  assert.equal(s.sent.length, 0, "nothing is signed before the folder is checked");
  mkdirSync(join(dir, ".git"));
  s.noRepo = true;
  const r = await run([...args, "--json"]);
  assert.equal(r.code, EXIT.OK, r.err);
  const signedBy = r.json()["maintainer"] as string;
  assert.deepEqual([s.lastCall().method, ...s.lastCall().values], ["register_repo", "acme/new", signedBy, usdcTokenId(), 70_000_000n, 1_209_600n]);
  const file = JSON.parse(readFileSync(join(dir, ".github/arrabon.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual([file["repo"], file["maintainer"], file["token"], file["contract"]], ["acme/new", signedBy, usdcTokenId(), BOND_CONTRACT]);
  assert.equal(parseRepoConfigFile(JSON.stringify(file)).repo, "acme/new");
  for (const w of ["arrabon.yml", "arrabon-pr.yml"]) assert.match(readFileSync(join(dir, ".github/workflows", w), "utf8"), /uses: Milliebanned\/arrabon\/action@[0-9a-f]{40} /);
  rmSync(join(dir, ".github"), { recursive: true });
  const shown = (await run([...args, "--timeout", "7d"])).out;
  assert.match(shown, /time limit: +7 days to decide/, "the owner can check the days as well as the amount");
  assert.match(shown, /Then run: (arrabon|node ".*cli\.js") settle --repo acme\/new/);
  const sent = s.sent.length;
  assert.match((await run(args)).err, /already set up/);
  assert.equal(s.sent.length, sent);
});

test("agent gives the agent its own key and prints settings with real paths and the limit, never the secret", async () => {
  const r = await run(["agent", "--max-amount", "12", "--json"]);
  assert.equal(r.code, EXIT.OK, r.err);
  const key = join(dir, "agent.key");
  const server = r.json()["config"].mcpServers.arrabon as { args: string[]; env: Record<string, string> };
  assert.deepEqual(server.env, { BOND_KEY_FILE: key, BOND_MAX_AMOUNT: "12", BOND_MAX_FEE: "1" });
  assert.match(server.args[0]!, /client[\\/]dist[\\/]mcp\.js$/);
  assert.ok(existsSync(key) && !r.out.includes(readFileSync(key, "utf8").trim()));
  assert.equal(existsSync(join(dir, "testnet.key")), false, "the owner's own key is not shared with the agent");
  assert.equal((await run(["agent", "--max-amount", "lots"])).code, EXIT.USAGE);
});
