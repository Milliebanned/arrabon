/**
 * Reads the list kept by Vouch (https://github.com/mitchellh/vouch): one handle per line, optionally `platform:handle`,
 * `-` in front for a denounced person, free text after a space, `#` for comments.
 */
export type VouchList = ReadonlyMap<string, 'vouched' | 'denounced'>;

export function parseVouchFile(text: string): VouchList {
  const list = new Map<string, 'vouched' | 'denounced'>();
  for (const line of text.split(/\r\n?|\n/)) {
    const entry = line.trim().split(/\s/, 1)[0]!;
    const m = /^(-?)(?:([a-z0-9]+):)?@?([a-z0-9_-]+(?:\[bot\])?)$/i.exec(entry);
    if (!m || (m[2] && m[2].toLowerCase() !== 'github')) continue;
    const login = m[3]!.toLowerCase();
    // A name listed both ways stays denounced.
    if (list.get(login) !== 'denounced') list.set(login, m[1] ? 'denounced' : 'vouched');
  }
  return list;
}
