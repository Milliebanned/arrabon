import type { BondInfo, CloseReason, RepoConfigFile, RepoInfo, RequiredReason, Status, Submission } from './types';

/** Hidden marker that identifies the single comment this Action owns. */
export const COMMENT_MARKER = '<!-- submission-bond:v1 -->';
const CLOSED_RE = /<!-- submission-bond:closed=(slashed|grace_expired) -->/;

export function readClosedFlag(body: string): CloseReason | null {
  const m = CLOSED_RE.exec(body);
  return m ? (m[1] as CloseReason) : null;
}

export function hasCommentMarker(body: string): boolean {
  return body.includes(COMMENT_MARKER);
}

const DECIMALS = 7n;

/** `10000000` -> `1.0000000`. Amounts are integers in the token's smallest unit (SPEC section 1). */
export function formatAmount(units: bigint): string {
  const scale = 10n ** DECIMALS;
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const frac = (abs % scale).toString().padStart(Number(DECIMALS), '0');
  return `${neg ? '-' : ''}${abs / scale}.${frac}`;
}

export interface RenderContext {
  status: Status;
  reason?: string;
  submission: Submission;
  config: RepoConfigFile;
  repoInfo?: RepoInfo;
  bond?: BondInfo;
  bondId?: string;
  nonce?: string;
  malformedRaw?: string;
  earlier?: number[];
  graceDeadline?: Date;
  /** Set when this Action closed (or earlier closed) the submission. */
  closed: CloseReason | null;
  /** True when the submission is closed right now (or is being closed in this run). Text only; the header flag is sticky. */
  showClosed: boolean;
  now: Date;
}

function header(extra?: CloseReason | null): string {
  return extra ? `${COMMENT_MARKER}\n<!-- submission-bond:closed=${extra} -->` : COMMENT_MARKER;
}

const FOOTER =
  '\n\n---\n<sub>Submission Bond check. On Stellar testnet the deposit is a test token with no monetary value. ' +
  'This comment is updated in place when the bond status changes.</sub>';

function nonceExample(): string {
  return '`Bond-Nonce: <32 hex characters>`';
}

function instructions(c: RenderContext): string {
  const repo = c.config.repo.toLowerCase();
  const login = c.submission.author.login;
  const min = c.repoInfo ? c.repoInfo.minAmount : undefined;
  const minHuman = min !== undefined ? ` The repository minimum is ${formatAmount(min)} tokens (${min.toString()} units); \`--amount\` defaults to it.` : '';
  const kind = c.submission.kind === 'pull_request' ? 'pull request' : 'issue';
  return [
    '**How to post a bond** with the project CLI `bondctl` (see the `client/` package of Submission Bond; needs a funded testnet account holding the bond token):',
    '',
    '```sh',
    `export BOND_CONTRACT=${c.config.contract}`,
    'export BOND_SECRET_KEY=S...   # or pass --key-file; use a dedicated testnet key',
    `bondctl post --repo ${repo} --login ${login}`,
    '```',
    '',
    `\`bondctl post\` creates a fresh nonce, locks the deposit and prints the exact line to paste, \`Bond-Nonce: <32 hex characters>\`.${minHuman}`,
    '',
    `Add that line to the **description** of this ${kind} and save. The nonce goes in the body, not in a comment. The bond is tied to your GitHub login (\`${login}\`) and to this one submission.`,
    '',
    `Best order: post the bond **before**, or right after, you open the ${kind}. The check runs again when you edit the description.`,
  ].join('\n');
}

function graceLine(c: RenderContext): string {
  if (c.showClosed || !c.graceDeadline) return '';
  return `\n\nIf no valid bond is attached by **${c.graceDeadline.toISOString()}**, this will be closed automatically. A closed submission is never reopened automatically; a maintainer can reopen it.`;
}

function requiredHeadline(reason: RequiredReason | undefined, c: RenderContext): string {
  switch (reason) {
    case 'malformed_marker':
      return `The \`Bond-Nonce:\` line in the description is not valid (found \`${c.malformedRaw ?? ''}\`). It must be exactly ${nonceExample()} with 32 hex characters (0-9, a-f).`;
    case 'bond_not_found':
      return `No bond was found on-chain for nonce \`${c.nonce}\` and login \`${c.submission.author.login}\` (bond id \`${c.bondId}\`). It may not be confirmed yet, the nonce may have a typo, or the bond was posted for a different login.`;
    case 'wrong_repo':
      return `Bond \`${c.bondId}\` exists but was posted for a different repository (\`${c.bond?.repo}\`), not \`${c.config.repo}\`.`;
    case 'wrong_maintainer':
      return `Bond \`${c.bondId}\` exists but is held under a different maintainer address than the one this repository publishes, so it does not count here.`;
    case 'amount_too_low':
      return `Bond \`${c.bondId}\` holds ${c.bond ? formatAmount(c.bond.amount) : '?'} tokens, below this repository's minimum of ${c.repoInfo ? formatAmount(c.repoInfo.minAmount) : '?'}.`;
    case 'nonce_reused':
      return `This nonce was already used on an earlier submission (${(c.earlier ?? []).map((n) => `#${n}`).join(', ')}). One bond covers one submission; use a new nonce and post a new bond.`;
    default:
      return `Unknown submitters must post a small refundable deposit (a "bond") before a maintainer reads this ${c.submission.kind === 'pull_request' ? 'pull request' : 'issue'}. No bond was found in the description.`;
  }
}

function deadlineLine(bond: BondInfo, now: Date): string {
  const d = new Date(Number(bond.deadline) * 1000);
  if (now.getTime() >= d.getTime()) {
    return `The maintainer's decision window ended ${d.toISOString()}. Anyone can now call \`claim_timeout\` to refund the deposit.`;
  }
  return `The maintainer can accept or slash until ${d.toISOString()}. After that the deposit can only be refunded.`;
}

/** Body of the single bot comment for this submission, or null when no comment should exist for this status. */
export function renderComment(c: RenderContext): string | null {
  const h = header(c.closed);
  const who = `@${c.submission.author.login}`;
  switch (c.status) {
    case 'required': {
      const closedNote = c.showClosed && c.closed
        ? `\n\n**Closed:** ${c.closed === 'grace_expired' ? 'no valid bond was attached within the grace period' : 'the bond was slashed'}. A maintainer can reopen it; it will not be reopened automatically.`
        : '';
      return `${h}\n### Bond required\n\n${who}, ${requiredHeadline(c.reason as RequiredReason | undefined, c)}\n\n${instructions(c)}${graceLine(c)}${closedNote}${FOOTER}`;
    }
    case 'posted':
      return `${h}\n### Bond posted\n\nA valid bond (\`${c.bondId}\`, ${c.bond ? formatAmount(c.bond.amount) : '?'} tokens) is locked for this submission. It is waiting for a maintainer decision.\n\n${c.bond ? deadlineLine(c.bond, c.now) : ''}${c.showClosed && c.closed ? `\n\nThis submission was closed earlier by the bond check (${c.closed}); a maintainer can reopen it.` : ''}${FOOTER}`;
    case 'accepted':
      return `${h}\n### Bond accepted\n\nA maintainer accepted this submission and the deposit (\`${c.bondId}\`) was refunded to the payer.${c.showClosed && c.closed ? `\n\nThis submission was closed earlier by the bond check (${c.closed}); a maintainer can reopen it.` : ''}${FOOTER}`;
    case 'slashed':
      return `${h}\n### Bond slashed\n\nA maintainer judged this submission to be spam and the deposit (\`${c.bondId}\`) went to the maintainer. ${c.showClosed ? 'This submission has been closed. A maintainer can reopen it; it will not be reopened automatically.' : ''}${FOOTER}`;
    case 'expired':
      return `${h}\n### Bond expired\n\nNo maintainer decision was made in time, so the deposit (\`${c.bondId}\`) is refundable to the payer. The bond was valid.${c.showClosed && c.closed ? `\n\nThis submission was closed earlier by the bond check (${c.closed}); a maintainer can reopen it.` : ''}${FOOTER}`;
    case 'exempt':
      return `${h}\n### No bond needed\n\n${who} is a trusted contributor of this repository, so no bond is required.${FOOTER}`;
    case 'unprotected':
      return `${h}\n### Bond check inactive\n\n${
        c.reason === 'token_mismatch'
          ? `The bond token registered on-chain for \`${c.config.repo}\` differs from the token in \`.github/submission-bond.json\`, so this repository is **not protected** and no bond is required.`
          : `\`${c.config.repo}\` is not registered on the Submission Bond contract under the maintainer address in \`.github/submission-bond.json\`, so this repository is **not protected** and no bond is required.`
      }${FOOTER}`;
    default:
      return null;
  }
}
