import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BondClient, ConfigError, deriveBondId } from "../src/index.js";
import { checkBondInput, getRepoRuleInput, postBondInput } from "../src/agent-tools.js";
import { createMcpServer, TOOL_DESCRIPTIONS } from "../src/mcp-server.js";
import { MAINTAINER, PAYER, TestDoubleTransport, bondNative, repoNative, testSigner } from "./test-double-transport.js";

const NONCE = "00112233445566778899aabbccddeeff";

async function connect(env: Record<string, string> = {}, signerFails = false) {
  const t = new TestDoubleTransport();
  t.onRead("get_repo", () => repoNative());
  t.onRead("get_bond", () => bondNative());
  const server = createMcpServer({
    client: new BondClient(t),
    env,
    getSigner: () => {
      if (signerFails) throw new ConfigError("No secret key: set BOND_SECRET_KEY");
      return testSigner(PAYER);
    },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as Array<{ text: string }>)[0]!.text;
    return { isError: Boolean(r.isError), body: JSON.parse(text) as Record<string, unknown> };
  };
  return { t, client, call };
}

test("input schemas accept valid and reject invalid arguments", () => {
  const post = z.object(postBondInput);
  assert.ok(post.safeParse({ repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat" }).success);
  assert.ok(post.safeParse({ repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", amount: "1.5" }).success);
  assert.ok(post.safeParse({ repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", amount: 2 }).success);
  assert.ok(!post.safeParse({ repo: "acme/widgets" }).success);
  assert.ok(!post.safeParse({ repo: "a", github_login: "x" }).success);
  assert.ok(!post.safeParse({ repo: "acme/widgets", maintainer: MAINTAINER, github_login: "x", amount: {} }).success);
  assert.ok(z.object(getRepoRuleInput).safeParse({ repo: "acme/widgets" }).success);
  assert.ok(!z.object(getRepoRuleInput).safeParse({}).success);
  assert.ok(!z.object(checkBondInput).safeParse({ repo: "acme/widgets", maintainer: MAINTAINER, github_login: "x" }).success);
});

test("server lists exactly the three tools with honest descriptions", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["check_bond", "get_repo_rule", "post_bond"]);
  const post = tools.find((t) => t.name === "post_bond")!;
  assert.match(post.description!, /MOVES TEST FUNDS/);
  assert.match(post.description!, /BOND_MAX_AMOUNT/);
  assert.equal(post.annotations?.readOnlyHint, false);
  assert.equal(tools.find((t) => t.name === "get_repo_rule")!.annotations?.readOnlyHint, true);
  assert.equal(TOOL_DESCRIPTIONS.check_bond.includes("Read-only"), true);
  assert.deepEqual((post.inputSchema as { required?: string[] }).required?.sort(), ["github_login", "repo"]);
});

test("get_repo_rule returns the repo's rules", async () => {
  const { call } = await connect();
  const r = await call("get_repo_rule", { repo: "acme/widgets", maintainer: MAINTAINER });
  assert.equal(r.isError, false);
  assert.equal(r.body.minAmount, "10000000");
});

test("post_bond posts the minimum by default and returns marker, hash, explorer link", async () => {
  const { call, t } = await connect();
  const r = await call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat" });
  assert.equal(r.isError, false);
  assert.match(String(r.body.marker), /^Bond-Nonce: [0-9a-f]{32}$/);
  assert.match(String(r.body.explorer_url), /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\//);
  assert.equal(r.body.transaction_hash, "ab".repeat(32));
  assert.equal(t.writes.length, 1);
  assert.equal(r.body.bond_id, deriveBondId("acme/widgets", "octocat", String(r.body.nonce)));
});

test("post_bond refuses above the default cap (3x min) and above BOND_MAX_AMOUNT, without signing", async () => {
  const a = await connect();
  const over = await a.call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", amount: "3.0000001" });
  assert.equal(over.isError, true);
  assert.equal(over.body.error, "AmountCapError");
  assert.equal(a.t.writes.length, 0);
  const atCap = await a.call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", amount: "3" });
  assert.equal(atCap.isError, false);

  const b = await connect({ BOND_MAX_AMOUNT: "1.5" }, true); // signer would fail, proving cap is checked first
  const r = await b.call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", amount: "2" });
  assert.equal(r.body.error, "AmountCapError");
  const bad = await (await connect({ BOND_MAX_AMOUNT: "lots" })).call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat" });
  assert.equal(bad.isError, true);
});

test("post_bond refuses below the repo minimum and reports a missing key clearly", async () => {
  const a = await connect();
  const low = await a.call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", amount: "0.5" });
  assert.equal(low.isError, true);
  assert.equal(low.body.error, "AmountTooLow");
  const b = await connect({}, true);
  const nokey = await b.call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat" });
  assert.equal(nokey.isError, true);
  assert.match(String(nokey.body.message), /BOND_SECRET_KEY/);
});

test("check_bond reports status and label; invalid input is an error result", async () => {
  const { call } = await connect();
  const r = await call("check_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", nonce: NONCE });
  assert.equal(r.body.label, "bond:posted");
  assert.equal(r.body.valid, true);
  const bad = await call("check_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat", nonce: "short" });
  assert.equal(bad.isError, true);
});

test("maintainer comes from the argument or BOND_MAINTAINER; the agent cannot override the operator's value", async () => {
  const a = await connect({ BOND_MAINTAINER: MAINTAINER });
  const ok = await a.call("post_bond", { repo: "Acme/Widgets", github_login: "octocat" });
  assert.equal(ok.isError, false);
  assert.equal(ok.body.maintainer, MAINTAINER);
  assert.equal(typeof ok.body.token, "string");
  assert.deepEqual(a.t.calls[0]!.args, ["acme/widgets", MAINTAINER]);
  const over = await a.call("post_bond", { repo: "acme/widgets", maintainer: PAYER, github_login: "octocat" });
  assert.equal(over.isError, true);
  assert.equal(over.body.error, "ConfigError");
  const b = await connect();
  const none = await b.call("get_repo_rule", { repo: "acme/widgets" });
  assert.equal(none.isError, true);
  assert.match(String(none.body.message), /maintainer is required/);
  const badAddr = await b.call("get_repo_rule", { repo: "acme/widgets", maintainer: "GBAD" });
  assert.equal(badAddr.isError, true);
});

test("BOND_TOKEN pins the token the agent will pay with", async () => {
  const { call, t } = await connect({ BOND_TOKEN: PAYER });
  const r = await call("post_bond", { repo: "acme/widgets", maintainer: MAINTAINER, github_login: "octocat" });
  assert.equal(r.isError, true);
  assert.equal(r.body.error, "TokenMismatch");
  assert.equal(t.writes.length, 0);
});
