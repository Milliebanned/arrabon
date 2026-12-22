import { StellarTransport } from "./chain.js";
import { BondClient } from "./client.js";
import { resolveConfig, type ConfigInput } from "./config.js";

/** Build a BondClient that talks to a real Soroban RPC server. */
export function createStellarClient(input: ConfigInput, env: Record<string, string | undefined> = process.env): BondClient {
  return new BondClient(new StellarTransport(resolveConfig(input, env)));
}
