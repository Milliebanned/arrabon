import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSweep } from '../src/core/sweep';
import { NOW, cfg, submission } from './helpers';

const items = (from: number, count: number, label: string) =>
  Array.from({ length: count }, (_, i) => submission({ number: from + i, labels: [label] }));
const plan = (open: ReturnType<typeof items>, max: number, now = NOW) => planSweep(open, [], { config: cfg(), now, max }).items.map((s) => s.number);

test('waiting items keep a quarter of the slots, and unused slots are shared', () => {
  const both = plan([...items(1, 50, 'bond:required'), ...items(100, 50, 'bond:posted')], 20);
  assert.equal(both.filter((n) => n >= 100).length, 5);
  assert.equal(both.length, 20);
  assert.equal(plan([...items(1, 2, 'bond:required'), ...items(100, 50, 'bond:posted')], 20).filter((n) => n >= 100).length, 18);
  assert.deepEqual(plan([...items(1, 1, 'bond:required'), ...items(100, 1, 'bond:posted')], 1), [1]);
});
test('every item gets a turn within a day of hourly or quarter-hourly runs', () => {
  for (const minutes of [15, 60]) {
    const seen = new Set<number>();
    for (let m = 0; m < 24 * 60; m += minutes) for (const n of plan(items(1, 100, 'bond:required'), 25, new Date(NOW.getTime() + m * 60_000))) seen.add(n);
    assert.equal(seen.size, 100, `${minutes} minutes`);
  }
});
