#!/usr/bin/env node
// Collects the data for study/README.md. Read only. Node 22+, no dependencies.
// Needs GITHUB_TOKEN, or a logged-in `gh`. Usage: node study/collect.mjs [owner/name ...]
//
// PLAN, fixed before any pull request was looked at (23 December 2026):
//   repos   the five below   window  opened 2026-06-01 to 2026-11-22 (UTC)
//   sample  the 150 most recently opened pull requests in that window, per repo
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const REPOS = ['godotengine/godot', 'ghostty-org/ghostty', 'astral-sh/uv', 'matplotlib/matplotlib', 'python/cpython'];
const FROM = '2026-06-01T00:00:00Z';
const TO = '2026-11-22T00:00:00Z';
const SAMPLE = 150;

const token = process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gql(query, variables = {}) {
  for (let attempt = 1; ; attempt++) {
    let why;
    try {
      const res = await fetch('https://api.github.com/graphql', {
        method: 'POST', // GraphQL reads are POSTs; every operation here is a query
        headers: { authorization: `bearer ${token}`, 'user-agent': 'retrospective-study' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(60_000),
      });
      const body = await res.json();
      if (res.ok && body.data && !body.errors) return body.data;
      why = JSON.stringify(body.errors ?? body.message ?? res.status);
    } catch (e) {
      why = String(e);
    }
    if (attempt === 5) throw new Error(why);
    console.error(`retry ${attempt}: ${why.slice(0, 200)}`);
    await sleep(attempt * 15_000);
  }
}

const PAGE = `query($o:String!,$n:String!,$c:String){repository(owner:$o,name:$n){
  pullRequests(first:50,after:$c,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{
    number createdAt closedAt mergedAt state isDraft authorAssociation
    labels(first:30){nodes{name}}
    author{__typename login ... on User{id} ... on Bot{id}}
    timelineItems(first:1,itemTypes:[CLOSED_EVENT,MERGED_EVENT]){nodes{__typename
      ... on ClosedEvent{createdAt actor{__typename login} closer{__typename}}
      ... on MergedEvent{createdAt actor{__typename login}}}}
    lastClose:timelineItems(last:1,itemTypes:[CLOSED_EVENT]){nodes{
      ... on ClosedEvent{actor{__typename login} closer{__typename}}}}
  }}}}`;

async function collect(repo) {
  const [o, n] = repo.split('/');
  const prs = [];
  for (let c = null, done = false; !done; ) {
    const { pageInfo, nodes } = (await gql(PAGE, { o, n, c })).repository.pullRequests;
    for (const p of nodes) {
      if (p.createdAt >= TO) continue;
      if (p.createdAt < FROM || prs.length === SAMPLE) { done = true; break; }
      prs.push(p);
    }
    c = pageInfo.endCursor;
    if (!pageInfo.hasNextPage) done = true;
  }

  // Merged pull requests by the same author before this one was opened. `seen` must be at least 1 (this very pull
  // request); 0 means search hides the author and the count cannot be trusted.
  const known = prs.filter((p) => p.author);
  for (let i = 0; i < known.length; i += 10) {
    const parts = known.slice(i, i + 10).map((p, k) => {
      const who = p.author.__typename === 'Bot' ? `app/${p.author.login}` : p.author.login;
      const q = (extra) => JSON.stringify(`repo:${repo} is:pr author:${who} ${extra}`);
      return `m${k}:search(type:ISSUE,query:${q(`is:merged merged:<${p.createdAt}`)}){issueCount}
              s${k}:search(type:ISSUE,query:${q('')}){issueCount}`;
    });
    const d = await gql(`{${parts.join('\n')}}`);
    known.slice(i, i + 10).forEach((p, k) => {
      p.prior = d[`m${k}`].issueCount;
      p.seen = d[`s${k}`].issueCount;
    });
    await sleep(1500);
  }

  // Second look at authors with no earlier merged pull request: any commit of theirs already on the default branch?
  // GitHub's CONTRIBUTOR label is about commits. A commit counts unless it came in through this pull request or
  // through one merged after this one was opened (its date can be older than its arrival).
  for (const p of known.filter((p) => p.prior === 0 && p.author.id)) {
    const d = await gql(`query($o:String!,$n:String!,$id:ID!,$t:GitTimestamp!){repository(owner:$o,name:$n){defaultBranchRef{target{... on Commit{
      history(first:30,author:{id:$id},until:$t){nodes{associatedPullRequests(first:5){nodes{number mergedAt}}}}}}}}}`,
      { o, n, id: p.author.id, t: p.createdAt });
    p.priorCommit = d.repository.defaultBranchRef.target.history.nodes.some((c) =>
      c.associatedPullRequests.nodes.every((a) => a.number !== p.number && (!a.mergedAt || a.mergedAt < p.createdAt)));
  }

  const who = (actor, p) => !actor ? 'unknown' : actor.login === p.author?.login ? 'author' : actor.__typename === 'Bot' ? 'bot' : 'other';
  const index = new Map(); // author -> order of appearance; no name is written out
  const TRUSTED = ['dependabot', 'renovate', 'github-actions'];
  const rows = prs.map((p) => {
    const first = p.timelineItems.nodes[0];
    const last = p.lastClose.nodes[0];
    if (p.author && !index.has(p.author.login)) index.set(p.author.login, index.size + 1);
    return {
      n: p.number, created: p.createdAt, closed: p.closedAt, merged: p.mergedAt, state: p.state, draft: p.isDraft,
      labels: p.labels.nodes.map((l) => l.name), // added after the first look at the results, see README
      assocNow: p.authorAssociation,
      author: p.author ? index.get(p.author.login) : null,
      bot: p.author?.__typename === 'Bot',
      trustedBot: p.author?.__typename === 'Bot' && TRUSTED.includes(p.author.login),
      priorMerged: p.prior ?? null, priorCommit: p.priorCommit ?? null, searchable: p.author ? p.seen > 0 : null,
      firstDecision: first?.createdAt ?? p.closedAt,
      closedBy: p.state === 'CLOSED' ? who(last?.actor, p) : null,
      closedByCommit: p.state === 'CLOSED' && last?.closer?.__typename === 'Commit',
    };
  });
  const out = { repo, collectedAt: new Date().toISOString(), from: FROM, to: TO, sample: SAMPLE };
  mkdirSync(new URL('data/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`data/${repo.replace('/', '__')}.json`, import.meta.url),
    `${JSON.stringify(out).slice(0, -1)},"prs":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
  console.log(`${repo}: ${rows.length} pull requests, ${rows.at(-1)?.created} to ${rows[0]?.created}`);
}

for (const repo of process.argv.length > 2 ? process.argv.slice(2) : REPOS) await collect(repo);
