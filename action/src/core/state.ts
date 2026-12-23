import type { CloseReason } from './types';

/**
 * What the Action remembers about a submission. It lives in hidden lines at the very top of its own comment, which the
 * author cannot edit. Only that anchored header is ever parsed, so text further down can never change the state.
 */
export interface CommentState {
  /** Why this Action closed the submission, if it did. */
  closed: CloseReason | null;
  /** ISO time of the notice that a bond is required. The grace period starts here, not at the submission's creation. */
  since: string | null;
  /** The deposit named in the notice, in the token's smallest unit. It can only go down afterwards. */
  need: bigint | null;
  /** The bond linked to this submission. Once linked it stays linked, whatever the author edits. */
  bond: string | null;
}

export const COMMENT_MARKER = '<!-- submission-bond:v1 -->';
export const EMPTY_STATE: CommentState = { closed: null, since: null, need: null, bond: null };

const HEADER_RE = new RegExp(
  `^${COMMENT_MARKER}\\r?\\n` +
    '(?:<!-- submission-bond:closed=(slashed|grace_expired) -->\\r?\\n)?' +
    '(?:<!-- submission-bond:since=(\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z) -->\\r?\\n)?' +
    '(?:<!-- submission-bond:need=(\\d{1,39}) -->\\r?\\n)?' +
    '(?:<!-- submission-bond:bond=([0-9a-f]{64}) -->\\r?\\n)?',
);
/** v0.1.0 comments had no bond line, but named the bond first thing in the text of a valid status. */
const V010_BOND_RE = /^### Bond (?:posted|accepted|slashed|expired)\r?\n\r?\n[^\n`]*`([0-9a-f]{64})`/;

export function hasCommentMarker(body: string): boolean {
  return body.startsWith(COMMENT_MARKER);
}

export function readState(body: string | null | undefined): CommentState {
  const m = HEADER_RE.exec(body ?? '');
  if (!m) return EMPTY_STATE;
  return {
    closed: (m[1] as CloseReason | undefined) ?? null,
    since: m[2] ?? null,
    need: m[3] ? BigInt(m[3]) : null,
    bond: m[4] ?? V010_BOND_RE.exec((body ?? '').slice(m[0].length))?.[1] ?? null,
  };
}

export function writeHeader(s: CommentState): string {
  return [
    COMMENT_MARKER,
    ...(s.closed ? [`<!-- submission-bond:closed=${s.closed} -->`] : []),
    ...(s.since ? [`<!-- submission-bond:since=${s.since} -->`] : []),
    ...(s.need !== null ? [`<!-- submission-bond:need=${s.need} -->`] : []),
    ...(s.bond ? [`<!-- submission-bond:bond=${s.bond} -->`] : []),
    '',
  ].join('\n');
}

/** The same comment with the closed flag removed. Used when closing failed after the comment was written. */
export function withoutClosedFlag(body: string): string {
  const m = HEADER_RE.exec(body);
  return m ? writeHeader({ ...readState(body), closed: null }) + body.slice(m[0].length) : body;
}
