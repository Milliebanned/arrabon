import type { ExemptReason, RepoConfigFile, Submission } from './types';

/**
 * SPEC section 5, rule 3: exempt if the login is in `trusted` (case-insensitive), or the author_association is in
 * `trustedAssociations`. A bot is exempt only when listed; `dependabot` and `dependabot[bot]` are both accepted for a bot.
 * Submissions created before the optional `enforceFrom` date are exempt too.
 */
export function exemptionReason(config: RepoConfigFile, submission: Pick<Submission, 'author' | 'createdAt'>): ExemptReason | null {
  const { author, createdAt } = submission;
  const login = author.login.toLowerCase();
  const trusted = new Set(config.trusted.map((t) => t.toLowerCase()));
  if (trusted.has(login)) return 'exempt_login';
  if (author.type === 'Bot' && trusted.has(login.replace(/\[bot\]$/, ''))) return 'exempt_login';
  if (config.trustedAssociations.includes(author.association.toUpperCase())) return 'exempt_association';
  if (config.enforceFrom && new Date(createdAt).getTime() < new Date(config.enforceFrom).getTime()) return 'exempt_before_start';
  return null;
}
