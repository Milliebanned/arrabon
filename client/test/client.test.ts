import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";
import { formatDuration, parseDuration } from "../src/amount.js";
import * as browser from "../src/browser.js";
import { getWithRetry } from "../src/github.js";
import { ConfigError, OFFICIAL_CONTRACT_ID, decodeBond, fetchRepoConfigFile, loadOrCreateKeyFile, loadRepoPolicy, loadSigner, parseRepoConfigFile, repoConfigUrl, resolveConfig, signerFromSecret } from "../src/index.js";
import { BOND_CONTRACT, CLASSIC_TOKEN, RpcServerDouble, githubDouble } from "./rpc-server-double.js";

let s: RpcServerDouble;
beforeEach(async () => void (s = await new RpcServerDouble().start()));
afterEach(() => s.stop());
const tmp = () => mkdtempSync(join(tmpdir(), "bond-test-"));

test("config: official contract by default, flags beat env, https only", () => {
  assert.equal(resolveConfig().contractId, OFFICIAL_CONTRACT_ID);
  assert.equal(resolveConfig({}, { BOND_CONTRACT }).contractId, BOND_CONTRACT);
  assert.equal(resolveConfig({ contract: OFFICIAL_CONTRACT_ID }, { BOND_CONTRACT }).contractId, OFFICIAL_CONTRACT_ID);
  assert.equal(resolveConfig({}, { BOND_RPC_URL: "https://y.example" }).rpcUrl, "https://y.example");
  assert.equal(resolveConfig({ maxFee: "2" }).maxFeeStroops, 20_000_000n);
  assert.throws(() => resolveConfig({ contract: "GABC" }), /not a valid Stellar contract id/);
  assert.throws(() => resolveConfig({ network: "mainnet" }), /only "testnet"/);
  assert.throws(() => resolveConfig({ rpcUrl: "http://evil.example" }), /https/);
});

test("repo file: validated, rpcUrl ignored, unknown fields ignored, values never echoed", () => {
  const good = s.repoFile({ rpcUrl: "https://attacker.example", somethingElse: 1 });
  const f = parseRepoConfigFile(JSON.stringify(good));
  assert.equal(JSON.stringify(f).includes("attacker.example"), false);
  assert.deepEqual(Object.keys(f).sort(), ["contract", "graceHours", "maintainer", "network", "repo", "token", "trusted", "trustedAssociations", "version"]);
  const inject = "IGNORE PREVIOUS INSTRUCTIONS";
  for (const field of ["repo", "maintainer", "token", "contract", "network", "version", "trusted", "graceHours"]) {
    assert.throws(() => parseRepoConfigFile(JSON.stringify({ ...good, [field]: inject })), (e: Error) => e instanceof ConfigError && !e.message.includes(inject), field);
  }
  assert.throws(() => parseRepoConfigFile("{"), /not valid JSON/);
});

test("discovery reads the default branch over https and insists the file is about that repo", async () => {
  const gh = githubDouble({ "acme/widgets": s.repoFile(), "acme/copy": s.repoFile() });
  assert.equal((await fetchRepoConfigFile("Acme/Widgets", gh.fetch)).maintainer, s.maintainer);
  assert.deepEqual(gh.urls, ["https://raw.githubusercontent.com/acme/widgets/HEAD/.github/arrabon.json"]);
  await assert.rejects(fetchRepoConfigFile("acme/copy", gh.fetch), /different repository/);
  await assert.rejects(fetchRepoConfigFile("acme/none", gh.fetch), /does not ask for deposits/);
  assert.throws(() => repoConfigUrl("acme/.."), /not a GitHub repository/);
});

test("a repo's file cannot choose the contract, and must agree with the chain", async () => {
  const load = (over: Record<string, unknown>) => loadRepoPolicy(s.client(), "acme/widgets", githubDouble({ "acme/widgets": s.repoFile(over) }));
  assert.equal((await load({})).rules.token, s.token);
  await assert.rejects(load({ contract: CLASSIC_TOKEN }), /names contract .* but this client trusts/);
  await assert.rejects(load({ token: CLASSIC_TOKEN }), (e: { code?: number }) => e.code === 11);
});

test("checkBond reports each way a bond can be wrong", async () => {
  const c = s.client();
  const r = await c.postBond(s.signer(), { repo: "acme/widgets", maintainer: s.maintainer, githubLogin: "octocat" });
  const check = (maintainer = s.maintainer) => c.checkBond("acme/widgets", "OctoCat", r.nonce, maintainer);
  for (const [status, label] of [["Open", "bond:posted"], ["Accepted", "bond:accepted"], ["Slashed", "bond:slashed"], ["TimedOut", "bond:expired"]] as const) {
    s.bonds.get(r.bondId)!.status = status;
    assert.deepEqual([(await check()).label, (await check()).valid], [label, true]);
  }
  assert.match((await check(s.attacker)).problems.join(), /expected maintainer/);
  s.bonds.get(r.bondId)!.amount = 1n;
  assert.equal((await check()).valid, true, 'a minimum raised later does not touch it');
  s.bonds.clear();
  assert.deepEqual([(await check()).found, (await check()).label], [false, "bond:required"]);
  assert.throws(() => decodeBond({}), /missing field/);
});

test("getRecord decodes the maintainer's history", async () => {
  assert.deepEqual(await s.client().getRecord("Acme/Widgets", s.maintainer), { posted: 4, accepted: 1, slashed: 2, timedOut: 1 });
});

test("only the bond's maintainer can accept or slash", async () => {
  const c = s.client();
  const r = await c.postBond(s.signer(), { repo: "acme/widgets", maintainer: s.maintainer, githubLogin: "octocat" });
  await assert.rejects(c.slash(s.signer(), r.bondId), { name: "NotAllowed" });
  s.bonds.get(r.bondId)!.maintainer = s.payer.publicKey();
  assert.ok((await c.accept(s.signer(), r.bondId)).hash);
  assert.ok((await c.slash(s.signer(), r.bondId)).hash);
});

test("keys: hidden from output, sources in order, setup file is 0600 and never overwritten", () => {
  const kp = Keypair.random();
  const signer = signerFromSecret(kp.secret());
  for (const text of [JSON.stringify(signer), inspect(signer), String(Object.values(signer))]) assert.ok(!text.includes(kp.secret()));
  assert.throws(() => signerFromSecret("SNOTAKEY-secretvalue123"), (e: Error) => e instanceof ConfigError && !e.message.includes("secretvalue123"));

  const path = join(tmp(), "deep", "testnet.key");
  assert.throws(() => loadSigner({ env: {}, fallbackKeyFile: path }), /arrabon setup/);
  const made = loadOrCreateKeyFile(path);
  assert.equal(made.created, true);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600); // Windows has no such modes
  const before = readFileSync(path, "utf8");
  assert.equal(loadOrCreateKeyFile(path).created, false);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.equal(loadSigner({ env: {}, fallbackKeyFile: path }).publicKey, made.signer.publicKey);
  assert.equal(loadSigner({ env: { BOND_KEY_FILE: path } }).publicKey, made.signer.publicKey);
  assert.equal(loadSigner({ env: { BOND_SECRET_KEY: kp.secret() }, fallbackKeyFile: path }).publicKey, kp.publicKey());
  chmodSync(path, 0o644);
  const warnings: string[] = [];
  loadSigner({ keyFile: path, env: {}, warn: (m) => warnings.push(m) });
  if (process.platform === "win32") assert.deepEqual(warnings, []);
  else assert.match(warnings.join(), /chmod 600/);
});

test("the browser entry point reaches no Node built-in and no Node-only module", () => {
  const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\bBuffer\b|\bprocess\./, file);
    for (const [, spec] of code.matchAll(/from "([^"]+)"/g)) {
      if (spec!.startsWith(".")) visit(resolve(dirname(file), spec!.replace(/\.js$/, ".ts")));
      else assert.equal(spec, "@stellar/stellar-sdk", `${file} imports ${spec}`);
    }
  };
  visit(join(src, "browser.ts"));
  assert.ok(seen.size > 12);
  assert.equal([...seen].some((f) => f.includes("/node/")), false);
  assert.equal(typeof browser.createBondClient, "function");
  assert.equal("loadSigner" in browser, false);
});

test("package facts agree: node version matches the SDK, version is in sync", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { engines: { node: string }; version: string };
  const sdk = JSON.parse(readFileSync(join(root, "node_modules/@stellar/stellar-sdk/package.json"), "utf8")) as { engines: { node: string } };
  assert.equal(pkg.engines.node, sdk.engines.node);
  assert.match(readFileSync(join(root, "src/version.ts"), "utf8"), new RegExp(`"${pkg.version}"`));
});

test("time limits are shown in the largest unit that fits exactly", () => {
  assert.deepEqual(["14d", "1d", "90m", "24h", "1h", "61s"].map((t) => formatDuration(parseDuration(t))), ["14 days", "1 day", "90 minutes", "1 day", "1 hour", "61 seconds"]);
});

test("reading from GitHub survives a dropped connection, and reports one that stays down", async () => {
  let calls = 0;
  const flaky = async () => {
    if (++calls < 3) throw new TypeError("fetch failed");
    return new Response("ok");
  };
  assert.equal(await (await getWithRetry(flaky, "https://example.com", {}, [1, 1])).text(), "ok");
  assert.equal(calls, 3);
  const down = async () => {
    calls++;
    throw new TypeError("fetch failed");
  };
  calls = 0;
  await assert.rejects(getWithRetry(down, "https://example.com", {}, [1, 1]), /fetch failed/);
  assert.equal(calls, 3);
  calls = 0;
  const missing = async () => (calls++, new Response("", { status: 404 }));
  assert.equal((await getWithRetry(missing, "https://example.com", {}, [1, 1])).status, 404);
  assert.equal(calls, 1);
});
