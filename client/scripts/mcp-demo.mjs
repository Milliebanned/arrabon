#!/usr/bin/env node
// Drives the real `bond-mcp` server over stdio, the way an AI agent host would, against the
// deployed testnet contract. Needs BOND_SECRET_KEY (a funded testnet key holding the test token)
// and a built client (`npm run build`). Moves test funds: it posts one bond.
//   BOND_SECRET_KEY=S... node scripts/mcp-demo.mjs <github-login>
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const cfg = JSON.parse(readFileSync(join(root, "examples", "sandbox-config.json"), "utf8"));
const login = process.argv[2];
if (!login || !process.env.BOND_SECRET_KEY) {
  console.error("usage: BOND_SECRET_KEY=S... node scripts/mcp-demo.mjs <github-login>");
  process.exit(2);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(here, "..", "dist", "mcp.js")],
  env: {
    PATH: process.env.PATH,
    BOND_SECRET_KEY: process.env.BOND_SECRET_KEY,
    BOND_CONTRACT: cfg.contract,
    BOND_MAINTAINER: cfg.maintainer,
    BOND_TOKEN: cfg.token,
    BOND_MAX_AMOUNT: "15",
  },
});
const client = new Client({ name: "mcp-demo", version: "0.1.0" });
await client.connect(transport);

const show = (label, r) => {
  const text = r.content?.map((c) => c.text).join("") ?? "";
  console.log(`\n== ${label}${r.isError ? " (error result)" : ""}\n${text}`);
  try { return JSON.parse(text); } catch { return {}; }
};

console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));
show("get_repo_rule", await client.callTool({ name: "get_repo_rule", arguments: { repo: cfg.repo } }));
const posted = show("post_bond", await client.callTool({ name: "post_bond", arguments: { repo: cfg.repo, github_login: login } }));
if (posted.nonce) {
  show("check_bond", await client.callTool({ name: "check_bond", arguments: { repo: cfg.repo, github_login: login, nonce: posted.nonce } }));
}
show("post_bond above the spending cap (must be refused)", await client.callTool({ name: "post_bond", arguments: { repo: cfg.repo, github_login: login, amount: "500" } }));
await client.close();
