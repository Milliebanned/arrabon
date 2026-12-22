import type { RepoConfigFile, Submission } from './types';

/**
 * SPEC section 5, rule 3: exempt if the login is in `trusted` (case-insensitive),
 * or the author_association is in `trustedAssociations`, or the author is a bot listed in `trusted`.
 * A bot is exempt only when listed; a bot's `dependabot` and `dependabot[bot]` spellings are both accepted.
 */
export function exemptionReason(
  config: RepoConfigFile,
  author: Submission['author'],
): 'exempt_login' | 'exempt_association' | null {
  const login = author.login.toLowerCase();
  const trusted = new Set(config.trusted.map((t) => t.toLowerCase()));
  if (trusted.has(login)) return 'exempt_login';
  if (author.type === 'Bot') {
    const bare = login.replace(/\[bot\]$/, '');
    if (trusted.has(bare) || trusted.has(`${bare}[bot]`)) return 'exempt_login';
  }
  if (config.trustedAssociations.includes(author.association.toUpperCase())) return 'exempt_association';
  return null;
}
