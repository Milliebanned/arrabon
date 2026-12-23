import { exemptionReason } from './exempt';
import { isBondLabel } from './labels';
import type { RepoConfigFile, Submission } from './types';

/** Without `enforceFrom`, a sweep ignores never-checked items older than this, so installing does not notify a whole backlog. */
export const DEFAULT_LOOKBACK_DAYS = 7;
const ROTATE_MS = 5 * 60_000; // the shortest schedule GitHub allows

/**
 * Does this earlier item of the same author still wait? Yes if we labelled it so, even if it was closed in the last week:
 * otherwise closing each one, opening the next and reopening them all later would dodge the growing deposit. A bulk poster's items can arrive before
 * the first label is set, so an unlabelled one counts too when it was opened less than a day before `than`.
 */
export function isUndecided(s: Submission, than: Pick<Submission, 'createdAt'>, enforceFrom?: string): boolean {
  const labels = s.labels.filter(isBondLabel).map((l) => l.toLowerCase());
  if (labels.length > 0) return labels.includes('bond:required') || labels.includes('bond:posted');
  if (s.state !== 'open') return false;
  const created = Date.parse(s.createdAt);
  return Date.parse(than.createdAt) - created < 86_400_000 && !(enforceFrom && created < Date.parse(enforceFrom));
}

/** With more items than slots, start at a scattered place each run, so no schedule keeps missing the same items. */
function rotate(items: Submission[], slots: number, now: Date): Submission[] {
  if (items.length <= slots) return items;
  const start = (Math.imul(Math.floor(now.getTime() / ROTATE_MS), 0x9e3779b1) >>> 0) % items.length;
  return [...items.slice(start), ...items.slice(0, start)].slice(0, slots);
}

/**
 * Which items a scheduled run looks at. New, unbonded and slashed-but-open items get most slots; items waiting for a decision
 * (open or closed) keep at least a quarter of the slots. Settled items are left alone.
 */
export function planSweep(
  open: Submission[],
  closed: Submission[],
  opts: { config: RepoConfigFile; now: Date; max: number },
): { items: Submission[]; skippedOld: number } {
  const { config, now, max } = opts;
  const lookback = now.getTime() - DEFAULT_LOOKBACK_DAYS * 86_400_000;
  const first: Submission[] = [];
  const waiting: Submission[] = [...closed];
  let skippedOld = 0;
  for (const s of open) {
    const labels = s.labels.filter(isBondLabel).map((l) => l.toLowerCase());
    if (labels.length === 0) {
      if (exemptionReason(config, s)) continue;
      if (!config.enforceFrom && new Date(s.createdAt).getTime() < lookback) skippedOld++;
      else first.push(s);
    } else if (labels.includes('bond:required') || labels.includes('bond:slashed')) first.push(s);
    else if (labels.includes('bond:posted')) waiting.push(s);
  }
  const waitingSlots = Math.min(waiting.length, Math.max(Math.floor(max / 4), max - first.length));
  // Waiting items run first: a decision noticed there can lower what the same author's other items need.
  return { items: [...rotate(waiting, waitingSlots, now), ...rotate(first, max - waitingSlots, now)], skippedOld };
}
