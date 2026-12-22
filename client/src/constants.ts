/** Network constants from docs/SPEC.md section 1. */
export const TESTNET = {
  name: "testnet",
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  explorerBase: "https://stellar.expert/explorer/testnet",
} as const;

export const DEFAULT_NETWORK = "testnet";
/** Token amounts have 7 decimals: 10000000 == 1.0000000. */
export const TOKEN_DECIMALS = 7;
export const BOND_ID_DOMAIN = "submission-bond/v1";
/** Contract limits from contracts/bond/src/lib.rs. */
export const MIN_TIMEOUT_SECS = 60n;
export const MAX_TIMEOUT_SECS = 90n * 24n * 60n * 60n;
export const MIN_REPO_LEN = 3;
export const MAX_REPO_LEN = 100;
/** Cap multiplier applied to min_amount when BOND_MAX_AMOUNT is unset. */
export const DEFAULT_CAP_MULTIPLIER = 3n;
