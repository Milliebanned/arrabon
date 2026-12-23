import type { Action, BondInfo, ChainResult, ExistingComment, RepoInfo, Submission } from '../core/types';

/** Read-only access to the Arrabon contract. */
export interface ChainReader {
  /** `repo` must already be the canonical lowercase name. */
  getRepo(repo: string, maintainer: string): Promise<ChainResult<RepoInfo>>;
  /** `bondIdHex` is 64 lowercase hex characters. */
  getBond(bondIdHex: string): Promise<ChainResult<BondInfo>>;
}

export interface BondUse {
  number: number;
  login: string;
  nonce: string;
  bondId: string;
}

/** The GitHub operations the Action needs. */
export interface GitHubPort {
  getSubmission(number: number): Promise<Submission>;
  /** The comment this Action wrote on the item, if any. */
  findBotComment(number: number): Promise<ExistingComment | null>;
  /**
   * Other issues/PRs by the SAME author that use this bond: an earlier one whose description carries the nonce, or any
   * one whose bot comment records the bond. `null` when GitHub could not be asked.
   */
  findPriorUse(use: BondUse): Promise<number[] | null>;
  /**
   * In how many different public projects that they do not own, with at least this many stars, did somebody merge this
   * person's pull requests? Looks at the latest 100. Merges by GitHub's own workflow account do not count.
   */
  countMergedElsewhere(login: string, minStars: number): Promise<number | null>;
  /** The same author's earlier items that wait for a deposit or a decision, open or closed in the last week. `null` when GitHub could not be asked. */
  countUndecidedBefore(submission: Submission, enforceFrom?: string): Promise<number | null>;
  /** Every open issue and PR, oldest first. */
  listOpen(): Promise<Submission[]>;
  /** Closed items that can still change: waiting for a decision, or recently edited to add a bond. */
  listClosedToRefresh(now: Date): Promise<Submission[]>;
  /** API requests left in this hour, as GitHub last reported it. */
  remainingRequests(): number;
  apply(number: number, kind: Submission['kind'], action: Action): Promise<void>;
}
