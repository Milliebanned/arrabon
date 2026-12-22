import type { Status } from './types';

export const LABEL_PREFIX = 'bond:';

/** SPEC section 6 status mapping. Only these statuses carry a label. */
export const STATUS_LABEL: Partial<Record<Status, string>> = {
  required: 'bond:required',
  posted: 'bond:posted',
  accepted: 'bond:accepted',
  slashed: 'bond:slashed',
  expired: 'bond:expired',
};

export const ALL_BOND_LABELS = Object.values(STATUS_LABEL) as string[];

export const LABEL_META: Record<string, { color: string; description: string }> = {
  'bond:required': { color: 'd93f0b', description: 'A refundable bond is required before this is reviewed' },
  'bond:posted': { color: 'fbca04', description: 'Bond posted, waiting for the maintainer' },
  'bond:accepted': { color: '0e8a16', description: 'Maintainer accepted; deposit refunded' },
  'bond:slashed': { color: 'b60205', description: 'Maintainer judged this spam; deposit forfeited' },
  'bond:expired': { color: 'c5def5', description: 'No decision in time; deposit refunded' },
};

export function isBondLabel(label: string): boolean {
  return label.toLowerCase().startsWith(LABEL_PREFIX);
}
