#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createStellarClient } from "./index.js";
import { AgentLedger, defaultStateFile } from "./node/agent-ledger.js";
import { loadAgentPolicy } from "./node/agent-policy.js";
import { loadSigner } from "./node/keys.js";
import { createMcpServer } from "./node/mcp-server.js";

// stdout carries the protocol; all diagnostics go to stderr and never include secrets.
const log = (m: string) => void process.stderr.write(m + "\n");
try {
  const { env } = process;
  const client = createStellarClient({}, env);
  const server = createMcpServer({
    client,
    ledger: new AgentLedger(env.BOND_STATE_FILE?.trim() || defaultStateFile()),
    getSigner: () => loadSigner({ env, warn: log }),
    env,
  });
  await server.connect(new StdioServerTransport());
  log(`arrabon-mcp: ready on stdio (Stellar testnet, contract ${client.contractId})`);
  try {
    loadAgentPolicy(env, client.passphrase);
  } catch (e) {
    log(`arrabon-mcp: read-only until configured: ${(e as Error).message}`);
  }
} catch (e) {
  log(`arrabon-mcp: failed to start: ${(e as Error).message}`);
  process.exit(1);
}
