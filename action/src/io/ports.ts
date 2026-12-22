import type { Action, BondInfo, ChainResult, ExistingComment, RepoInfo, Submission } from '../core/types';

/** Read-only access to the Submission Bond contract. */
export interface ChainReader {
  /** `repo` must already be the canonical lowercase name. */
  getRepo(repo: string, maintainer: string): Promise<ChainResult<RepoInfo>>;
  /** `bondIdHex` is 64 lowercase hex characters. */
  getBond(bondIdHex: string): Promise<ChainResult<BondInfo>>;
}

/** The GitHub operations the Action needs. */
export interface GitHubPort {
  getSubmission(number: number): Promise<Submission>;
  /** The bot-authored comment carrying the hidden marker, if any. */
  findBotComment(number: number): Promise<ExistingComment | null>;
  /** Earlier issues/PRs whose body carries `nonce`. `null` when the search is unavailable. */
  findEarlierWithNonce(nonce: string, beforeNumber: number): Promise<number[] | null>;
  /** Open issues/PRs that already carry a bond:* label, oldest first. */
  listOpenBondItems(max: number): Promise<number[]>;
  apply(number: number, kind: Submission['kind'], action: Action): Promise<void>;
}
