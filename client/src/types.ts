export type BondStatus = "Open" | "Accepted" | "Slashed" | "TimedOut";

export interface RepoConfig {
  maintainer: string;
  token: string;
  /** Receives slashed deposits. The contract refuses a repo where this is the maintainer. */
  slashTo: string;
  minAmount: bigint;
  timeoutSecs: bigint;
  active: boolean;
}

/** How a maintainer has treated bonds for one repo so far. Open bonds are posted minus the other three. */
export interface RepoRecord {
  posted: number;
  accepted: number;
  slashed: number;
  timedOut: number;
}

export interface Bond {
  repo: string;
  payer: string;
  maintainer: string;
  token: string;
  slashTo: string;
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
  /** The contract that was called. */
  contract: string;
  /** Most this transaction can cost in fees, in stroops. The network refunds what it does not use. */
  maxFeeStroops: bigint;
}

/** `.github/submission-bond.json` (docs/SPEC.md section 5). */
export interface RepoConfigFile {
  version: 1;
  network: "testnet";
  contract: string;
  repo: string;
  maintainer: string;
  token: string;
  /** Informational; when present it must equal the on-chain value. */
  slashTo?: string;
  trusted: string[];
  trustedAssociations: string[];
  graceHours: number;
}
