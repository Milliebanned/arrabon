export type BondStatus = "Open" | "Accepted" | "Slashed" | "TimedOut";

export interface RepoConfig {
  maintainer: string;
  token: string;
  minAmount: bigint;
  timeoutSecs: bigint;
  active: boolean;
}

export interface Bond {
  repo: string;
  payer: string;
  maintainer: string;
  token: string;
  amount: bigint;
  createdAt: bigint;
  deadline: bigint;
  status: BondStatus;
}

/** Label mapping from docs/SPEC.md section 6. */
export const STATUS_LABELS: Record<BondStatus | "None", string> = {
  Open: "bond:posted",
  Accepted: "bond:accepted",
  Slashed: "bond:slashed",
  TimedOut: "bond:expired",
  None: "bond:required",
};

/** Result of a signed (or dry-run) contract call. */
export interface TxResult {
  dryRun: boolean;
  /** Absent for a dry run. */
  hash?: string;
  explorerUrl?: string;
  ledger?: number;
  /** Simulation resource fee in stroops, when known. */
  minResourceFee?: string;
}

/** `.github/submission-bond.json` (docs/SPEC.md section 5). */
export interface RepoConfigFile {
  version: 1;
  network: "testnet";
  rpcUrl: string;
  contract: string;
  repo: string;
  maintainer: string;
  token: string;
  trusted: string[];
  trustedAssociations: string[];
  graceHours: number;
}
