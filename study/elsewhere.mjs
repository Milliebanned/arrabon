#!/usr/bin/env node
// Would "3 pull requests merged in other established projects" have spared the right people? For every pull request the
// default rules asked about, counts the author's work merged elsewhere before it was opened, with the bot's own search.
// Read only. Needs a logged-in `gh`. Writes study/elsewhere.json: "repo#number": count (no user names).
// Usage: node study/elsewhere.mjs   (about 2 minutes)
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { asked } from './analyse.mjs';

const MIN_STARS = 100;
const run = promisify(execFile);
const gql = async (query, vars) => {
  const args = ['api', 'graphql', '-f', `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => [typeof v === 'number' ? '-F' : '-f', `${k}=${v}`])];
  return JSON.parse((await run('gh', args, { maxBuffer: 1 << 24 })).stdout).data;
};
const dir = new URL('data/', import.meta.url);
const todo = readdirSync(dir).sort().flatMap((f) => {
  const s = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  return s.prs.filter(asked).map((p) => ({ repo: s.repo, n: p.n, created: p.created }));
});
const out = {};
const worker = async () => {
  for (let p = todo.pop(); p; p = todo.pop()) {
    const [owner, name] = p.repo.split('/');
    const a = await gql('query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){author{login}}}}', { o: owner, r: name, n: p.n });
    const login = a.repository.pullRequest.author?.login;
    if (!login) throw new Error(`${p.repo}#${p.n}: author gone`);
    const s = await gql('query($q:String!){search(type:ISSUE,first:100,query:$q){nodes{... on PullRequest{repository{stargazerCount}}}}}', {
      q: `is:pr is:merged is:public author:${login} -user:${login} merged:<${p.created} sort:created-desc`,
    });
    out[`${p.repo}#${p.n}`] = s.search.nodes.filter((x) => (x?.repository?.stargazerCount ?? 0) >= MIN_STARS).length;
  }
};
await Promise.all([1, 2, 3, 4].map(worker));
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
writeFileSync(new URL('elsewhere.json', import.meta.url), JSON.stringify(sorted, null, 1) + '\n');
console.log(`${Object.keys(sorted).length} written`);
