/**
 * SPEC section 4. The submitter adds one line to the body:  `Bond-Nonce: <32 hex>`.
 *
 * Normalisation choices (SPEC says "hex lowercase after trimming"):
 *  - the label is matched case-insensitively,
 *  - the hex is accepted in either case and lowercased, so `ABCDEF...` and `abcdef...` give one bond id,
 *  - the first valid line wins, even if a malformed `Bond-Nonce:` line appears before it.
 */
const VALID = /^[ \t]*Bond-Nonce:[ \t]*([0-9a-f]{32})[ \t]*$/im;
const ANY_LABEL = /^[ \t]*Bond-Nonce:[ \t]*(.*?)[ \t]*$/im;

export type MarkerResult =
  | { kind: 'found'; nonce: string }
  | { kind: 'malformed'; raw: string }
  | { kind: 'none' };

export function parseMarker(body: string | null | undefined): MarkerResult {
  // Normalise line endings so `$` anchors behave the same for CRLF bodies.
  const text = (body ?? '').replace(/\r\n?/g, '\n');
  const ok = VALID.exec(text);
  if (ok && ok[1]) return { kind: 'found', nonce: ok[1].toLowerCase() };
  const any = ANY_LABEL.exec(text);
  if (any) return { kind: 'malformed', raw: (any[1] ?? '').slice(0, 80) };
  return { kind: 'none' };
}

/** True when `body` carries exactly this nonce in a valid marker line (used to verify search hits). */
export function bodyHasNonce(body: string | null | undefined, nonce: string): boolean {
  const text = (body ?? '').replace(/\r\n?/g, '\n');
  const re = new RegExp(VALID.source, 'gim');
  for (const m of text.matchAll(re)) {
    if (m[1] && m[1].toLowerCase() === nonce.toLowerCase()) return true;
  }
  return false;
}
