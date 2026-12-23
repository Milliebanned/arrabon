import type { RepoConfigFile, RepoInfo } from './types';

/** However many submissions wait, nobody is asked for more than this many times the minimum. */
export const MAX_TIMES = 16n;

/** The deposit for someone who already has `undecided` earlier submissions waiting here: it multiplies with each one. */
export function depositFor(config: RepoConfigFile, repo: RepoInfo, undecided: number): bigint {
  const times = BigInt(config.repeatMultiplier) ** BigInt(Math.min(undecided, 4));
  return repo.minAmount * (times < MAX_TIMES ? times : MAX_TIMES);
}
