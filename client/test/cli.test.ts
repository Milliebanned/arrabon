import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";
import assert from "node:assert/strict";
import { BondClient, deriveBondId } from "../src/index.js";
import { EXIT, runCli } from "../src/cli-core.js";
import { MAINTAINER, PAYER, TEST_CONTRACT, TEST_TOKEN, TestDoubleTransport, bondNative, notFound, repoNative, testSigner } from "./test-double-transport.js";

const NONCE = "00112233445566778899aabbccddeeff";
const PAYER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 3));
const ID = deriveBondId("acme/widgets", "octocat", NONCE);

function harness(env: Record<string, string> = {}, signerKey = PAYER) {
  const t = new TestDoubleTransport();
  t.onRead("get_repo", () => repoNative());
  t.onRead("get_bond", () => bondNative());
  const out: string[] = [];
  const err: string[] = [];
  const run = (argv: string[]) =>
    runCli(argv, {
      env,
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
      makeClient: () => new BondClient(t),
      makeSigner: () => testSigner(signerKey),
    });
  return { t, run, out: () => out.join(""), err: () => err.join("") };
}

test("no command prints help and exits 2; --help exits 0", async () => {
  const a = harness();
  assert.equal(await a.run([]), EXIT.USAGE);
  assert.match(a.out(), /Usage: bondctl/);
  const b = harness();
  assert.equal(await b.run(["--help"]), EXIT.OK);
});

test("unknown command and unknown option are usage errors", async () => {
  const a = harness();
  assert.equal(await a.run(["frobnicate"]), EXIT.USAGE);
  assert.match(a.err(), /Unknown command/);
  const b = harness();
  assert.equal(await b.run(["status", "a/b", "--nope"]), EXIT.USAGE);
});

test("secret keys on the command line are refused and never echoed", async () => {
  const secret = "SABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW";
  for (const argv of [["post", "--secret", secret], ["post", `--secret-key=${secret}`]]) {
    const h = harness();
    assert.equal(await h.run(argv), EXIT.USAGE);
    assert.match(h.err(), /never accepted as command-line arguments/);
    assert.ok(!h.err().includes(secret) && !h.out().includes(secret));
    assert.equal(h.t.calls.length, 0);
  }
});

test("status prints rules, --json prints parseable JSON with string amounts", async () => {
  const h = harness();
  assert.equal(await h.run(["status", "acme/widgets", "--maintainer", MAINTAINER]), 0);
  assert.match(h.out(), /min amount:  1\.0000000/);
  const j = harness();
  assert.equal(await j.run(["status", "acme/widgets", "--maintainer", MAINTAINER, "--json"]), 0);
  const parsed = JSON.parse(j.out());
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.minAmount, "10000000");
  assert.equal(parsed.config.maintainer, MAINTAINER);
});

test("post prints the exact marker line and the hash/explorer link", async () => {
  const h = harness();
  assert.equal(await h.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "octocat", "--nonce", NONCE]), 0);
  assert.match(h.out(), new RegExp(`^Bond-Nonce: ${NONCE}$`, "m"));
  assert.match(h.out(), /explorer:    https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}/);
  assert.match(h.err(), /keep this line/);
  assert.match(h.err(), new RegExp(`maintainer:  ${MAINTAINER}`));
  assert.match(h.err(), new RegExp(`token:       ${TEST_TOKEN}`));
  const w = h.t.writes[0]!;
  assert.deepEqual(w.args.slice(1), ["acme/widgets", MAINTAINER, TEST_TOKEN, PAYER, 10_000_000n, 604800n]);
  assert.equal(h.t.writes.length, 1);
});

test("post --json and --dry-run", async () => {
  const h = harness();
  assert.equal(await h.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "octocat", "--nonce", NONCE, "--json"]), 0);
  const j = JSON.parse(h.out());
  assert.equal(h.err(), "");
  assert.equal(j.marker, `Bond-Nonce: ${NONCE}`);
  assert.equal(j.bondId, ID);
  assert.equal(j.marker.length > 0, true);
  const d = harness();
  assert.equal(await d.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "octocat", "--dry-run"]), 0);
  assert.match(d.out(), /dry run/);
  assert.equal(d.t.writes[0]!.dryRun, true);
  assert.ok(!/transaction:/.test(d.out()));
});

test("post validates arguments and honours BOND_MAX_AMOUNT", async () => {
  const a = harness();
  assert.equal(await a.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets"]), EXIT.USAGE);
  assert.match(a.err(), /--login/);
  const b = harness();
  assert.equal(await b.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "o", "--amount", "abc"]), EXIT.USAGE);
  const c = harness({ BOND_MAX_AMOUNT: "2" });
  assert.equal(await c.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "o", "--amount", "2.5"]), EXIT.FAILURE);
  assert.match(c.err(), /exceeds the spending cap/);
  assert.equal(c.t.writes.length, 0);
  const d = harness();
  assert.equal(await d.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "o", "--amount", "0.5"]), EXIT.FAILURE);
  assert.match(d.err(), /below the repository's minimum/);
});

test("check exit codes: 0 valid bond, 3 no bond or slashed", async () => {
  const args = ["check", "--repo", "acme/widgets", "--login", "octocat", "--nonce", NONCE];
  const a = harness();
  assert.equal(await a.run(args), 0);
  assert.match(a.out(), /bond:posted/);
  const b = harness();
  b.t.onRead("get_bond", () => notFound(4));
  assert.equal(await b.run(args), EXIT.NEGATIVE);
  assert.match(b.out(), /bond:required/);
  const c = harness();
  c.t.onRead("get_bond", () => bondNative({ status: ["Slashed"] }));
  assert.equal(await c.run([...args, "--json"]), EXIT.NEGATIVE);
  assert.equal(JSON.parse(c.out()).label, "bond:slashed");
});

test("accept/slash/claim-timeout need a valid bond id; maintainer check gives a clear failure", async () => {
  const bad = harness();
  assert.equal(await bad.run(["accept", "xyz"]), EXIT.USAGE);
  assert.equal(await bad.run(["accept"]), EXIT.USAGE);
  const wrongKey = harness({}, PAYER);
  assert.equal(await wrongKey.run(["accept", ID]), EXIT.USAGE);
  assert.match(wrongKey.err(), /not this bond's maintainer/);
  const ok = harness({}, MAINTAINER);
  assert.equal(await ok.run(["slash", ID]), 0);
  assert.match(ok.out(), /slashed/);
  assert.equal(await ok.run(["claim-timeout", ID, "--json"]), 0);
  assert.deepEqual(ok.t.writes.map((w) => w.method), ["slash", "claim_timeout"]);
});

test("contract errors surface as readable messages, JSON mode uses ok:false", async () => {
  const h = harness({}, MAINTAINER);
  h.t.onRead("get_bond", () => notFound(4));
  assert.equal(await h.run(["accept", ID]), EXIT.FAILURE);
  assert.match(h.err(), /No bond with this id exists/);
  const j = harness({}, MAINTAINER);
  j.t.onRead("get_bond", () => notFound(4));
  assert.equal(await j.run(["accept", ID, "--json"]), EXIT.FAILURE);
  const e = JSON.parse(j.out());
  assert.deepEqual([e.ok, e.error.name, e.error.code], [false, "BondNotFound", 4]);
});

test("register validates timeout bounds; bump needs exactly one target", async () => {
  const r = harness({}, MAINTAINER);
  assert.equal(await r.run(["register", "--repo", "acme/widgets", "--token", TEST_TOKEN, "--min-amount", "1", "--timeout", "10"]), EXIT.USAGE);
  assert.equal(await r.run(["register", "--repo", "acme/widgets", "--token", TEST_TOKEN, "--min-amount", "1", "--timeout", "91d"]), EXIT.USAGE);
  assert.equal(await r.run(["register", "--repo", "acme/widgets", "--token", TEST_TOKEN, "--min-amount", "1", "--timeout", "7d"]), 0);
  assert.deepEqual(r.t.writes[0]!.args.slice(3), [10_000_000n, 604800n]);
  const b = harness();
  assert.equal(await b.run(["bump"]), EXIT.USAGE);
  assert.equal(await b.run(["bump", "--repo", "acme/widgets", "--bond", ID]), EXIT.USAGE);
  assert.equal(await b.run(["bump", "--repo", "acme/widgets", "--maintainer", MAINTAINER]), 0);
  assert.equal(await b.run(["bump", "--bond", ID]), 0);
});

test("post needs a maintainer, and reads it from --config or BOND_MAINTAINER; conflicts are refused", async () => {
  const none = harness();
  assert.equal(await none.run(["post", "--repo", "acme/widgets", "--login", "o"]), EXIT.USAGE);
  assert.match(none.err(), /Missing maintainer/);
  const env = harness({ BOND_MAINTAINER: MAINTAINER });
  assert.equal(await env.run(["post", "--repo", "acme/widgets", "--login", "o"]), 0);
  const bad = harness();
  assert.equal(await bad.run(["post", "--repo", "acme/widgets", "--login", "o", "--maintainer", "GNOTVALID"]), EXIT.FAILURE);
  assert.match(bad.err(), /not a valid maintainer/);

  const dir = mkdtempSync(join(tmpdir(), "bond-cfg-"));
  const path = join(dir, "submission-bond.json");
  const cfg = { version: 1, network: "testnet", rpcUrl: "https://soroban-testnet.stellar.org", contract: TEST_CONTRACT, repo: "acme/widgets", maintainer: MAINTAINER, token: TEST_TOKEN, trusted: [], trustedAssociations: ["OWNER"], graceHours: 24 };
  writeFileSync(path, JSON.stringify(cfg));
  const f = harness();
  assert.equal(await f.run(["post", "--config", path, "--login", "o", "--max-lockup", "30d"]), 0);
  assert.equal(f.t.writes[0]!.args[6], 2592000n);
  const mism = harness();
  assert.equal(await mism.run(["post", "--config", path, "--login", "o", "--maintainer", PAYER]), EXIT.USAGE);
  const wrongRepo = harness();
  assert.equal(await wrongRepo.run(["post", "--config", path, "--repo", "acme/other", "--login", "o"]), EXIT.USAGE);
  writeFileSync(path, JSON.stringify({ ...cfg, token: PAYER_CONTRACT }));
  const tok = harness();
  assert.equal(await tok.run(["post", "--config", path, "--login", "o"]), EXIT.FAILURE);
  assert.match(tok.err(), /not the token this repository uses/);
  assert.equal(tok.t.writes.length, 0);
});

test("post refuses when the repo window is longer than --max-lockup", async () => {
  const h = harness();
  assert.equal(await h.run(["post", "--maintainer", MAINTAINER, "--repo", "acme/widgets", "--login", "o", "--max-lockup", "1d"]), EXIT.FAILURE);
  assert.match(h.err(), /longer than the maximum lock-up/);
  assert.equal(h.t.writes.length, 0);
});

test("repo names are lowercased before contract calls", async () => {
  const h = harness();
  assert.equal(await h.run(["status", "Acme/Widgets", "--maintainer", MAINTAINER]), 0);
  assert.deepEqual(h.t.calls[0]!.args, ["acme/widgets", MAINTAINER]);
});
