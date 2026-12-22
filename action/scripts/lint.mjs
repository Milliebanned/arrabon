// Guards for the claims in the README. Fails the build if shipped code could handle a secret key,
// or if a mock/test double leaks into src/.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const banned = [
  [/\bKeypair\b/, 'Keypair (the Action must never handle a secret key)'],
  [/\bsecretKey\b|\bsecret_key\b|\bfromSecret\b/i, 'secret key handling'],
  [/\.sign\s*\(/, 'transaction signing'],
  [/sendTransaction/, 'sending a transaction'],
  [/\bmock\b|\bstub\b|\bfake\b/i, 'mock/stub/fake in shipped code (test doubles live under test/)'],
  [/\bchild_process\b|\b(execSync|execFile|execFileSync|spawn|spawnSync|fork)\s*\(/, 'executing processes (the Action never runs submitted code)'],
  [/actions\/checkout/, 'checkout'],
];

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

let bad = 0;
for (const file of walk('src').filter((f) => f.endsWith('.ts'))) {
  const text = readFileSync(file, 'utf8');
  text.split('\n').forEach((line, i) => {
    for (const [re, why] of banned) {
      if (re.test(line)) {
        console.error(`${file}:${i + 1}: forbidden: ${why}\n  ${line.trim()}`);
        bad++;
      }
    }
  });
}
if (bad) process.exit(1);
console.log('lint: shipped code is clean');
