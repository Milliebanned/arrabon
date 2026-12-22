import { StellarTransport, type TransportTiming } from "./chain.js";
import { BondClient } from "./client.js";
import { resolveConfig, type ConfigInput, type Env } from "./config.js";

export interface CreateClientOptions extends ConfigInput {
  timing?: Partial<TransportTiming> | undefined;
}

/** Build a client that talks to a real Soroban RPC server. Reads no environment by itself; works in browsers. */
export function createBondClient(options: CreateClientOptions = {}, env: Env = {}): BondClient {
  return new BondClient(new StellarTransport(resolveConfig(options, env), options.timing));
}
