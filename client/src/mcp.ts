#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createStellarClient } from "./factory.js";
import { loadSigner } from "./keys.js";
import { createMcpServer } from "./mcp-server.js";

// stdout carries the protocol; all diagnostics go to stderr and never include secrets.
try {
  const server = createMcpServer({
    client: createStellarClient({}, process.env),
    getSigner: () => loadSigner({ env: process.env, warn: (m) => process.stderr.write(m + "\n") }),
    env: process.env,
  });
  await server.connect(new StdioServerTransport());
  process.stderr.write("bond-mcp: ready on stdio (Stellar testnet, test funds only)\n");
} catch (e) {
  process.stderr.write(`bond-mcp: failed to start: ${(e as Error).message}\n`);
  process.exit(1);
}
