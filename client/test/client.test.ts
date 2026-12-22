import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { BondClient, ConfigError, ContractError, ValidationError, AmountCapError, deriveBondId, parseAmount, resolveConfig, signerFromSecret, loadSigner, decodeBond } from "../src/index.js";
import { MAINTAINER, PAYER, TEST_CONTRACT, TestDoubleTransport, bondNative, notFound, repoNative, testSigner } from "./test-double-transport.js";

const NONCE = "00112233445566778899aabbccddeeff";
const ID = deriveBondId("acme/widgets", "octocat", NONCE);

function setup() {
  const t = new TestDoubleTransport();
  t.onRead("get_repo", () => repoNative());
  return { t, c: new BondClient(t) };
}

test("getRepo / getBond decode contract structs", async () => {
  const { t, c } = setup();
  t.onRead("get_bond", () => bondNative());
  const r = await c.getRepo("Acme/Widgets", MAINTAINER);
  assert.deepEqual(t.calls[0]!.args, ["acme/widgets", MAINTAINER]);
  assert.deepEqual(r, { maintainer: MAINTAINER, token: r.token, minAmount: 10_000_000n, timeoutSecs: 604800n, active: true });
  const b = await c.getBond(ID);
  assert.equal(b.status, "Open");
  assert.equal(b.amount, 10_000_000n);
  assert.equal(t.calls.find((x) => x.method === "get_bond")!.args[0] instanceof Uint8Array, true);
  assert.equal(decodeBond(bondNative({ status: ["Slashed"] })).status, "Slashed");
  assert.throws(() => decodeBond(bondNative({ status: ["Weird"] })), /Unknown bond status/);
  assert.throws(() => decodeBond({}), /missing field/);
});

test("postBond derives the id, defaults to the minimum and returns the marker line", async () => {
  const { t, c } = setup();
  let prepared = "";
  const r = await c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "Octocat", nonce: NONCE, onPrepared: (p) => (prepared = p.marker) });
  assert.equal(r.marker, `Bond-Nonce: ${NONCE}`);
  assert.equal(prepared, r.marker);
  assert.equal(r.bondId, ID);
  assert.equal(r.amount, 10_000_000n);
  assert.equal(r.hash, "ab".repeat(32));
  assert.equal(r.explorerUrl, `https://stellar.expert/explorer/testnet/tx/${"ab".repeat(32)}`);
  const w = t.writes[0]!;
  assert.equal(w.method, "post_bond");
  assert.equal(Buffer.from(w.args[0] as Uint8Array).toString("hex"), ID);
  assert.deepEqual(w.args.slice(1), ["acme/widgets", MAINTAINER, repoNative().token, PAYER, 10_000_000n, 604800n]);
  assert.equal(r.token, repoNative().token);
  assert.equal(r.maxTimeoutSecs, 604800n);
});

test("postBond generates a fresh nonce when none is given", async () => {
  const { c } = setup();
  const a = await c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "octocat" });
  const b = await c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "octocat" });
  assert.match(a.nonce, /^[0-9a-f]{32}$/);
  assert.notEqual(a.nonce, b.nonce);
});

test("postBond refuses locally: below minimum, inactive, over cap, nothing submitted", async () => {
  const { t, c } = setup();
  await assert.rejects(c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "o", amount: 1n }), (e: ContractError) => e.code === 6);
  await assert.rejects(c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "o", amount: parseAmount("31"), cap: parseAmount("30") }), AmountCapError);
  t.onRead("get_repo", () => repoNative({ active: false }));
  await assert.rejects(c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "o" }), (e: ContractError) => e.code === 10);
  assert.equal(t.writes.length, 0);
});

test("postBond pins token and lock-up: mismatch and too-long windows are refused before signing", async () => {
  const { t, c } = setup();
  const base = { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "octocat" };
  await assert.rejects(c.postBond(testSigner(), { ...base, expectedToken: PAYER }), (e: ContractError) => e.code === 11);
  await assert.rejects(c.postBond(testSigner(), { ...base, maxLockupSecs: 3600n }), (e: ContractError) => e.code === 12);
  assert.equal(t.writes.length, 0);
  await c.postBond(testSigner(), { ...base, expectedToken: repoNative().token as string, maxLockupSecs: 999999n });
  assert.equal(t.writes[0]!.args[6], 999999n);
});

test("dry run is passed to the transport and yields no hash", async () => {
  const { t, c } = setup();
  const r = await c.postBond(testSigner(), { repo: "acme/widgets", maintainer: MAINTAINER, githubLogin: "octocat", nonce: NONCE, dryRun: true });
  assert.equal(r.dryRun, true);
  assert.equal(r.hash, undefined);
  assert.equal(r.minResourceFee, "12345");
  assert.equal(t.writes[0]!.dryRun, true);
});

test("accept/slash require the signer to be the bond's maintainer", async () => {
  const { t, c } = setup();
  t.onRead("get_bond", () => bondNative());
  await assert.rejects(c.accept(testSigner(PAYER), ID), ValidationError);
  assert.equal(t.writes.length, 0);
  const r = await c.slash(testSigner(MAINTAINER), ID);
  assert.equal(t.writes[0]!.method, "slash");
  assert.ok(r.hash);
  await c.accept(testSigner(MAINTAINER), ID);
  assert.equal(t.writes[1]!.method, "accept");
});

test("claimTimeout, bump and register build the right calls", async () => {
  const { t, c } = setup();
  const s = testSigner(MAINTAINER);
  await c.claimTimeout(s, ID);
  await c.bumpBond(s, ID);
  await c.bumpRepo(s, "acme/widgets", MAINTAINER);
  await c.registerRepo(s, { repo: "acme/widgets", token: repoNative().token, minAmount: 5n, timeoutSecs: 120n });
  await c.updateRepo(s, { repo: "acme/widgets", minAmount: 6n, timeoutSecs: 130n, active: false });
  assert.deepEqual(t.writes.map((w) => w.method), ["claim_timeout", "bump_bond", "bump_repo", "register_repo", "update_repo"]);
  assert.deepEqual(t.writes[3]!.args, ["acme/widgets", MAINTAINER, repoNative().token, 5n, 120n]);
  assert.deepEqual(t.writes[4]!.args, ["acme/widgets", MAINTAINER, 6n, 130n, false]);
  assert.deepEqual(t.writes[2]!.args, ["acme/widgets", MAINTAINER]);
  await assert.rejects(c.claimTimeout(s, "nothex"), ValidationError);
});

test("checkBond maps statuses to the SPEC labels", async () => {
  const { t, c } = setup();
  const cases: Array<[string, string]> = [["Open", "bond:posted"], ["Accepted", "bond:accepted"], ["Slashed", "bond:slashed"], ["TimedOut", "bond:expired"]];
  for (const [status, label] of cases) {
    t.onRead("get_bond", () => bondNative({ status: [status] }));
    const r = await c.checkBond("acme/widgets", "Octocat", NONCE);
    assert.equal(r.label, label);
    assert.equal(r.valid, true);
    assert.equal(r.bondId, ID);
  }
});

test("checkBond: missing bond, wrong maintainer, low amount, wrong repo", async () => {
  const { t, c } = setup();
  t.onRead("get_bond", () => notFound(4));
  const none = await c.checkBond("acme/widgets", "octocat", NONCE);
  assert.deepEqual([none.found, none.valid, none.label], [false, false, "bond:required"]);

  t.onRead("get_bond", () => bondNative());
  assert.match((await c.checkBond("acme/widgets", "octocat", NONCE, PAYER)).problems.join(), /expected maintainer/);
  t.onRead("get_bond", () => bondNative({ amount: 1n }));
  assert.match((await c.checkBond("acme/widgets", "octocat", NONCE)).problems.join(), /below the repo minimum/);
  t.onRead("get_bond", () => bondNative({ repo: "acme/other" }));
  const wrong = await c.checkBond("acme/widgets", "octocat", NONCE);
  assert.equal(wrong.valid, false);
  t.onRead("get_bond", () => bondNative());
  t.onRead("get_repo", () => notFound(2));
  assert.match((await c.checkBond("acme/widgets", "octocat", NONCE)).problems.join(), /not registered/);
});

test("other contract errors propagate from checkBond", async () => {
  const { t, c } = setup();
  t.onRead("get_bond", () => notFound(5));
  await assert.rejects(c.checkBond("acme/widgets", "octocat", NONCE), (e: ContractError) => e.code === 5);
});

test("config resolution: flags beat env, testnet defaults, validation", () => {
  const cfg = resolveConfig({}, { BOND_CONTRACT: TEST_CONTRACT });
  assert.equal(cfg.rpcUrl, "https://soroban-testnet.stellar.org");
  assert.equal(cfg.passphrase, "Test SDF Network ; September 2015");
  assert.equal(resolveConfig({ rpcUrl: "https://x.example" }, { BOND_CONTRACT: TEST_CONTRACT, BOND_RPC_URL: "https://y.example" }).rpcUrl, "https://x.example");
  assert.equal(resolveConfig({}, { BOND_CONTRACT: TEST_CONTRACT, BOND_RPC_URL: "https://y.example" }).rpcUrl, "https://y.example");
  assert.throws(() => resolveConfig({}, {}), ConfigError);
  assert.throws(() => resolveConfig({ contract: "GABC" }, {}), /not a valid Stellar contract id/);
  assert.throws(() => resolveConfig({ contract: TEST_CONTRACT, network: "mainnet" }, {}), /only "testnet"/);
  assert.throws(() => resolveConfig({ contract: TEST_CONTRACT, rpcUrl: "http://evil.example" }, {}), /https/);
  assert.equal(resolveConfig({ contract: TEST_CONTRACT, rpcUrl: "http://localhost:8000" }, {}).rpcUrl, "http://localhost:8000");
});

test("signers: valid secret works, errors never echo the secret, no-key error is helpful", () => {
  const kp = Keypair.random();
  const s = signerFromSecret(kp.secret());
  assert.equal(s.publicKey, kp.publicKey());
  assert.ok(!JSON.stringify(s).includes(kp.secret()));
  assert.ok(!String(Object.values(s)).includes(kp.secret()));
  assert.equal(StrKey.isValidEd25519PublicKey(s.publicKey), true);
  assert.throws(() => signerFromSecret("SNOTAKEY-secretvalue123"), (e: Error) => e instanceof ConfigError && !e.message.includes("secretvalue123"));
  assert.throws(() => loadSigner({ env: {} }), /BOND_SECRET_KEY/);
  assert.equal(loadSigner({ env: { BOND_SECRET_KEY: kp.secret() } }).publicKey, kp.publicKey());
  assert.throws(() => loadSigner({ env: {}, keyFile: "/nonexistent/key" }), /Cannot read key file/);
});

test("repo config file: parsing and validation (SPEC section 5)", async () => {
  const { parseRepoConfigFile } = await import("../src/index.js");
  const good = { version: 1, network: "testnet", rpcUrl: "https://soroban-testnet.stellar.org", contract: TEST_CONTRACT, repo: "acme/widgets", maintainer: MAINTAINER, token: repoNative().token, trusted: ["a"], trustedAssociations: ["OWNER"], graceHours: 12 };
  const f = parseRepoConfigFile(JSON.stringify(good));
  assert.equal(f.token, good.token);
  assert.equal(f.graceHours, 12);
  assert.throws(() => parseRepoConfigFile("{"), /not valid JSON/);
  assert.throws(() => parseRepoConfigFile(JSON.stringify({ ...good, repo: "Acme/Widgets" })), /lowercase/);
  assert.throws(() => parseRepoConfigFile(JSON.stringify({ ...good, token: "nope" })), /token/);
  assert.throws(() => parseRepoConfigFile(JSON.stringify({ ...good, maintainer: "nope" })), /maintainer/);
  assert.throws(() => parseRepoConfigFile(JSON.stringify({ ...good, version: 2 })), /version/);
  const { token: _t, ...noToken } = good;
  assert.throws(() => parseRepoConfigFile(JSON.stringify(noToken)), /token/);
});
