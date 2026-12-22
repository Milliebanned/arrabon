import { StrKey } from "@stellar/stellar-sdk";
import { DEFAULT_NETWORK, TESTNET } from "./constants.js";
import { ConfigError } from "./errors.js";

export interface ClientConfig {
  contractId: string;
  rpcUrl: string;
  network: "testnet";
  passphrase: string;
}

export interface ConfigInput {
  contract?: string | undefined;
  rpcUrl?: string | undefined;
  network?: string | undefined;
}

type Env = Record<string, string | undefined>;

/** Resolve config from explicit values first, then BOND_CONTRACT / BOND_RPC_URL / BOND_NETWORK, then testnet defaults. */
export function resolveConfig(input: ConfigInput, env: Env): ClientConfig {
  const network = (input.network ?? env.BOND_NETWORK ?? DEFAULT_NETWORK).trim().toLowerCase();
  if (network !== "testnet") throw new ConfigError(`Unsupported network "${network}": version 1 supports only "testnet".`);

  const contractId = (input.contract ?? env.BOND_CONTRACT ?? "").trim();
  if (contractId === "") throw new ConfigError("No contract id: pass --contract or set BOND_CONTRACT to the deployed contract (C...).");
  if (!StrKey.isValidContract(contractId)) throw new ConfigError(`"${contractId}" is not a valid Stellar contract id (expected C... with 56 characters).`);

  const rpcUrl = (input.rpcUrl ?? env.BOND_RPC_URL ?? TESTNET.rpcUrl).trim();
  let url: URL;
  try {
    url = new URL(rpcUrl);
  } catch {
    throw new ConfigError(`"${rpcUrl}" is not a valid RPC URL.`);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new ConfigError("The RPC URL must use https (http is allowed only for localhost).");
  }
  return { contractId, rpcUrl, network: "testnet", passphrase: TESTNET.passphrase };
}
