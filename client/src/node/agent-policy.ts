import { StrKey } from "@stellar/stellar-sdk";
import { parseAmount, resolveCap } from "../amount.js";
import type { Env } from "../config.js";
import { DEFAULT_MAX_FEE_STROOPS } from "../constants.js";
import { ConfigError } from "../errors.js";
import { nativeTokenId } from "../tokens.js";
import type { LedgerLimits } from "./agent-ledger.js";

/** Limits the operator sets in the MCP server's environment. No tool argument can change them. */
export interface AgentPolicy extends LedgerLimits {
  /** Most one bond may cost, in smallest units. */
  cap: bigint;
  tokens: string[];
  /** When set, only repos run by this maintainer. */
  maintainer?: string | undefined;
}

const DEFAULT_MULTIPLE = 5n;
const DEFAULT_MAX_OPEN = 3;

export function loadAgentPolicy(env: Env, passphrase: string): AgentPolicy {
  const get = (name: string) => env[name]?.trim() || undefined;
  const cap = resolveCap(get("BOND_MAX_AMOUNT"));
  if (cap === undefined) throw new ConfigError("The operator has not set BOND_MAX_AMOUNT (the most one bond may cost, e.g. \"10\"), so this server will not spend. This cannot be set through a tool call.");

  const tokens = (get("BOND_TOKENS") ?? "XLM").split(",").map((t) => t.trim()).filter(Boolean).map((t) => (t.toUpperCase() === "XLM" ? nativeTokenId(passphrase) : t));
  if (tokens.length === 0 || tokens.some((t) => !StrKey.isValidContract(t))) throw new ConfigError('BOND_TOKENS must be a comma-separated list of "XLM" or C... token contracts.');

  const maintainer = get("BOND_MAINTAINER");
  if (maintainer !== undefined && !StrKey.isValidEd25519PublicKey(maintainer)) throw new ConfigError("BOND_MAINTAINER is not a valid G... address.");

  const maxOpenText = get("BOND_MAX_OPEN");
  if (maxOpenText !== undefined && !/^[1-9]\d{0,3}$/.test(maxOpenText)) throw new ConfigError("BOND_MAX_OPEN must be a whole number of at least 1.");

  const amountOr = (name: string, fallback: bigint) => {
    const v = get(name);
    return v === undefined ? fallback : parseAmount(v);
  };
  return {
    cap,
    tokens,
    maintainer,
    budget: amountOr("BOND_BUDGET_TOTAL", cap * DEFAULT_MULTIPLE),
    feeBudget: amountOr("BOND_FEE_BUDGET", amountOr("BOND_MAX_FEE", DEFAULT_MAX_FEE_STROOPS) * DEFAULT_MULTIPLE),
    maxOpen: maxOpenText === undefined ? DEFAULT_MAX_OPEN : Number(maxOpenText),
    allowDuplicates: get("BOND_ALLOW_DUPLICATES") === "1",
  };
}
