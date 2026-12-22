import { StrKey } from "@stellar/stellar-sdk";
import { DEFAULT_MAX_FEE_STROOPS, DEFAULT_NETWORK, OFFICIAL_CONTRACT_ID, TESTNET } from "./constants.js";
import { parseAmount } from "./amount.js";
import { ConfigError } from "./errors.js";

export interface ClientConfig {
  contractId: string;
  rpcUrl: string;
  network: "testnet";
  passphrase: string;
  maxFeeStroops: bigint;
}

export interface ConfigInput {
  /** Defaults to the official contract. */
  contract?: string | undefined;
  rpcUrl?: string | undefined;
  network?: string | undefined;
  /** Highest total fee to sign, in decimal XLM ("100"). */
  maxFee?: string | undefined;
}

export type Env = Record<string, string | undefined>;

const pick = (a: string | undefined, b: string | undefined): string | undefined => a ?? (b?.trim() || undefined);

/** Resolve config from explicit values, then BOND_* variables, then the official testnet defaults. Never from a repo's file. */
export function resolveConfig(input: ConfigInput = {}, env: Env = {}): ClientConfig {
  const network = (pick(input.network, env.BOND_NETWORK) ?? DEFAULT_NETWORK).trim().toLowerCase();
  if (network !== "testnet") throw new ConfigError(`Unsupported network "${network}": version 1 supports only "testnet".`);

  const contractId = (pick(input.contract, env.BOND_CONTRACT) ?? OFFICIAL_CONTRACT_ID).trim();
  if (!StrKey.isValidContract(contractId)) throw new ConfigError(`"${contractId}" is not a valid Stellar contract id (expected C... with 56 characters).`);

  const rpcUrl = (pick(input.rpcUrl, env.BOND_RPC_URL) ?? TESTNET.rpcUrl).trim();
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

  const maxFee = pick(input.maxFee, env.BOND_MAX_FEE);
  return { contractId, rpcUrl, network: "testnet", passphrase: TESTNET.passphrase, maxFeeStroops: maxFee === undefined ? DEFAULT_MAX_FEE_STROOPS : parseAmount(maxFee) };
}
