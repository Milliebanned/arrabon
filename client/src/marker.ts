import { validateNonce } from "./id.js";

/** The line a submitter pastes into an issue or pull request body. */
export function formatMarker(nonce: string): string {
  return `Bond-Nonce: ${validateNonce(nonce)}`;
}

// docs/SPEC.md section 4. The label is case-insensitive; the captured hex is lowercased.
const MARKER_RE = /^\s*Bond-Nonce:\s*([0-9a-f]{32})\s*$/im;

/** Return the nonce of the first marker in `body`, or null. */
export function parseMarker(body: string): string | null {
  const m = MARKER_RE.exec(body);
  return m && m[1] ? m[1].toLowerCase() : null;
}
