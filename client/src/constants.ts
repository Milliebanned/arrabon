/** Network constants from docs/SPEC.md section 1. */
export const TESTNET = {
  name: "testnet",
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  explorerBase: "https://stellar.expert/explorer/testnet",
  /** Circle's issuer of test USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses */
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  usdcFaucetUrl: "https://faucet.circle.com",
} as const;

/**
 * The official Arrabon contract on testnet. THE ONLY PLACE this id is written in the client:
 * change it here after a redeploy. Another contract is used only when the operator says so
 * (--contract, BOND_CONTRACT or an explicit library option), never because a repo's file names it.
 */
export const OFFICIAL_CONTRACT_ID = "CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F";

export const DEFAULT_NETWORK = "testnet";
/** Token amounts have 7 decimals: 10000000 == 1.0000000. */
export const TOKEN_DECIMALS = 7;
export const BOND_ID_DOMAIN = "submission-bond/v1";
/** Contract limits from contracts/bond/src/lib.rs. */
export const MIN_TIMEOUT_SECS = 60n;
export const MAX_TIMEOUT_SECS = 30n * 24n * 60n * 60n;
export const MIN_REPO_LEN = 3;
export const MAX_REPO_LEN = 128;
/** What a slash does, in the words every interface shows before a deposit is made. */
export const SLASH_NOTICE = "If the maintainer marks it as spam, the deposit is locked in the contract for good. Nobody receives it.";
/** Largest value the contract's i128 amounts can hold. */
export const MAX_I128 = (1n << 127n) - 1n;

/** Most we bid for inclusion, in stroops (0.01 XLM). The network charges less when it is not busy. */
export const INCLUSION_FEE_STROOPS = "100000";
/** Refuse to sign when the total fee is above this (100 XLM), unless the operator raises it. */
export const DEFAULT_MAX_FEE_STROOPS = 1_000_000_000n;
