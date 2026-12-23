/** The example workflows run with a write token on other people's submissions, so what they may contain is fixed here. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const files = readdirSync('examples').filter((f) => f.endsWith('.yml'));
const read = (f: string) => readFileSync(`examples/${f}`, 'utf8');
const MAIN = read('submission-bond.yml');
const PR = read('submission-bond-pr.yml');

const block = (text: string, key: string) => new RegExp(`^${key}:.*\\n((?:[ \\t]+.*\\n)+)`, 'm').exec(text)?.[1] ?? '';
const keys = (yaml: string) => [...yaml.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]);
const group = (text: string) => /^ {2}group: (.+)$/m.exec(text)?.[1];

test('example workflows run only this Action: no checkout and no shell', () => {
  assert.deepEqual(files.sort(), ['submission-bond-pr.yml', 'submission-bond.yml']);
  for (const f of files) {
    const uses = [...read(f).matchAll(/\buses:\s*(\S+)/g)].map((m) => m[1]);
    assert.deepEqual(uses, ['OWNER/submission-bond/action@REF'], f);
    assert.doesNotMatch(read(f), /^\s*(?:-\s+)?run:/m, f);
  }
});

test('example workflows use no value a submitter can write: the only event data is a number', () => {
  const allowed = new Set(['github.event.issue.number', 'github.event.pull_request.number', "'sweep'"]);
  for (const f of files) {
    for (const [, expression] of read(f).matchAll(/\$\{\{(.*?)\}\}/gs)) {
      for (const part of expression!.split('||')) assert.ok(allowed.has(part.trim()), `${f}: ${part.trim()}`);
    }
  }
});

test('pull_request_target lives alone in its own file, so the policy exception covers nothing else', () => {
  assert.deepEqual(keys(block(PR, 'on')), ['pull_request_target']);
  assert.match(block(PR, 'on'), /types: \[opened, edited, reopened\]/);
  assert.doesNotMatch(MAIN, /pull_request/);
});

test('both files share one concurrency group per pull request', () => {
  // A comment on a pull request arrives as issue_comment, where event.issue.number is the pull request's number.
  assert.equal(group(MAIN), "submission-bond-${{ github.event.issue.number || 'sweep' }}");
  assert.equal(group(PR), 'submission-bond-${{ github.event.pull_request.number }}');
});

test('the token gets three permissions and no more', () => {
  for (const f of files) {
    const granted = [...block(read(f), 'permissions').matchAll(/^ {2}([\w-]+): (\w+)/gm)].map((m) => `${m[1]}: ${m[2]}`);
    assert.deepEqual(granted, ['contents: read', 'issues: write', 'pull-requests: write'], f);
  }
});
