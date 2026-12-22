#!/usr/bin/env node
// A scripted MCP client (no AI model is involved). It starts the real bond-mcp server over stdio, the way an agent
// host would, and calls its tools in a fixed order. MOVES TEST FUNDS: it posts one bond.
//   BOND_KEY_FILE=~/.submission-bond/testnet.key node scripts/mcp-demo.mjs <owner/repo> <github-login>
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const [repo, login] = process.argv.slice(2);
if (!repo || !login || !(process.env.BOND_KEY_FILE || process.env.BOND_SECRET_KEY)) {
  console.error("usage: BOND_KEY_FILE=<path> node scripts/mcp-demo.mjs <owner/repo> <github-login>");
  process.exit(2);
}

// The server gets only its own settings, not this shell's whole environment.
const env = { PATH: process.env.PATH, HOME: process.env.HOME, BOND_MAX_AMOUNT: "15" };
for (const [k, v] of Object.entries(process.env)) if (k.startsWith("BOND_")) env[k] = v;

const client = new Client({ name: "scripted-mcp-demo", version: "0.2.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../dist/mcp.js", import.meta.url))], env }));

const call = async (label, name, args) => {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 });
  const text = r.content.map((c) => c.text).join("");
  console.log(`\n== ${label}${r.isError ? " (refused)" : ""}\n${text}`);
  return JSON.parse(text);
};

console.log("scripted MCP client, no AI model\ntools:", (await client.listTools()).tools.map((t) => t.name).join(", "));
await call("get_repo_rule", "get_repo_rule", { repo });
await call("post_bond above the operator's cap (must be refused)", "post_bond", { repo, github_login: login, amount: "500" });
const posted = await call("post_bond", "post_bond", { repo, github_login: login });
if (posted.ok) {
  await call("check_bond", "check_bond", { repo, github_login: login, nonce: posted.nonce });
  await call("post_bond again for the same submission (must be refused)", "post_bond", { repo, github_login: login });
  await call("post_bond retried with its nonce (returns the same bond)", "post_bond", { repo, github_login: login, nonce: posted.nonce });
}
await client.close();
process.exitCode = posted.ok ? 0 : 1;
