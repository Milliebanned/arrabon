/** Node entry point: the browser-safe library plus key files, config files and environment settings. */
import { createBondClient, type CreateClientOptions } from "./factory.js";
import type { BondClient } from "./client.js";
import type { Env } from "./config.js";

export * from "./browser.js";
export * from "./node/keys.js";
export * from "./node/config-file.js";

/** Like createBondClient, but fills gaps from BOND_CONTRACT, BOND_RPC_URL, BOND_NETWORK and BOND_MAX_FEE. */
export function createStellarClient(options: CreateClientOptions = {}, env: Env = process.env): BondClient {
  return createBondClient(options, env);
}
