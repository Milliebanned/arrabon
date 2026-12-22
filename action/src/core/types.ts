/** Shared types for the pure decision core. No I/O in this directory. */

export type BondStatus = 'Open' | 'Accepted' | 'Slashed' | 'TimedOut';

export interface RepoInfo {
  maintainer: string;
  token: string;
  minAmount: bigint;
  timeoutSecs: bigint;
  active: boolean;
  /** Where slashed deposits go. Absent on contracts older than this field. */
  slashTo?: string;
}

export interface BondInfo {
  repo: string;
  payer: string;
  maintainer: string;
  token: string;
  amount: bigint;
  createdAt: bigint;
  /** Unix seconds. */
  deadline: bigint;
  status: BondStatus;
  slashTo?: string;
}

/** Result of one chain read. `error` means "could not find out", never "no". */
export type ChainResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'not_found' }
  | { kind: 'error'; message: string };

export type Association =
  | 'OWNER'
  | 'MEMBER'
  | 'COLLABORATOR'
  | 'CONTRIBUTOR'
  | 'FIRST_TIME_CONTRIBUTOR'
  | 'FIRST_TIMER'
  | 'MANNEQUIN'
  | 'NONE';

export interface RepoConfigFile {
  version: 1;
  network: 'testnet';
  rpcUrl: string;
  contract: string;
  repo: string;
  maintainer: string;
  token: string;
  trusted: string[];
  trustedAssociations: string[];
  graceHours: number;
  /** Expected on-chain destination of slashed deposits. When set and different, the repo counts as unprotected. */
  slashTo?: string;
  /** ISO date. Submissions created before it never need a bond. */
  enforceFrom?: string;
  /** Page that helps a submitter post a bond. Linked first in the comment. */
  helpUrl?: string;
}

export type ConfigResult =
  | { kind: 'ok'; config: RepoConfigFile }
  | { kind: 'missing' }
  | { kind: 'invalid'; errors: string[] };

export interface Submission {
  kind: 'issue' | 'pull_request';
  number: number;
  state: 'open' | 'closed';
  author: {
    login: string;
    /** GitHub account type: 'User', 'Bot', 'Organization', ... */
    type: string;
    /** `author_association` from GitHub, e.g. OWNER, NONE. */
    association: string;
  };
  body: string;
  /** ISO 8601. */
  createdAt: string;
  labels: string[];
  /** Closed right now, and by this Action's own account. */
  closedByUs?: boolean;
}

/** The bot's previous comment on this submission, if any. */
export interface ExistingComment {
  id: number;
  body: string;
}

export interface DecideInput {
  /** The real repository, `owner/name`. */
  repo: string;
  config: ConfigResult;
  /** Explicit override for graceHours (action input). */
  graceHoursOverride?: number;
  /** Result of `get_repo(config.repo)`. Undefined only when config is not ok. */
  repoLookup?: ChainResult<RepoInfo>;
  /** The bond to judge: the one already linked to this submission, else the one derived from the description. */
  bondId?: string;
  /** Result of `get_bond(bondId)`. */
  bondLookup?: ChainResult<BondInfo>;
  /** Other submissions by the same author that already use this bond. `null` = could not find out. */
  priorUse: number[] | null;
  submission: Submission;
  existingComment: ExistingComment | null;
  now: Date;
  /** Post a comment on submissions when the repo is not protected. Default false. */
  commentWhenUnprotected?: boolean;
}

export type Status =
  | 'unconfigured'
  | 'config_invalid'
  | 'unprotected'
  | 'rpc_error'
  | 'reuse_check_error'
  | 'exempt'
  | 'paused'
  | 'required'
  | 'posted'
  | 'accepted'
  | 'slashed'
  | 'expired';

export type RequiredReason =
  | 'missing_marker'
  | 'malformed_marker'
  | 'bond_not_found'
  | 'wrong_repo'
  | 'wrong_maintainer'
  | 'nonce_reused'
  | 'already_settled';

export type ExemptReason = 'exempt_login' | 'exempt_association' | 'exempt_before_start';

export type UnprotectedReason = 'repo_not_registered' | 'token_mismatch' | 'slash_to_mismatch';

export type CloseReason = 'slashed' | 'grace_expired';

export interface Verdict {
  status: Status;
  reason?: RequiredReason | UnprotectedReason | 'repo_mismatch' | ExemptReason;
  bondId?: string;
  /** Human-readable lines for the Actions log. */
  notes: string[];
}

export type Action =
  | { type: 'add_label'; label: string }
  | { type: 'remove_label'; label: string }
  | { type: 'create_comment'; body: string }
  | { type: 'update_comment'; id: number; body: string }
  | { type: 'close'; reason: CloseReason }
  | { type: 'reopen' };

export interface Decision {
  verdict: Verdict;
  actions: Action[];
}
