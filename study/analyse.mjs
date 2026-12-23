#!/usr/bin/env node
// Prints every number used in study/README.md from study/data. Works offline. Usage: node study/analyse.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const dir = new URL('data/', import.meta.url);
const sets = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));

const TEAM = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const DAY = 86_400_000;
const team = (p) => p.trustedBot || TEAM.includes(p.assocNow);
// The estimate of the default rules on the day the pull request was opened.
const exempt = (p) => team(p) || p.priorMerged > 0 || p.priorCommit === true;
const usable = (p) => p.author !== null && p.searchable;
export const asked = (p) => usable(p) && !exempt(p);

const pct = (a, b) => (b ? `${a}/${b} (${Math.round((100 * a) / b)}%)` : '0/0');
const days = (p) => (p.firstDecision ? (Date.parse(p.firstDecision) - Date.parse(p.created)) / DAY : Infinity);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return !s.length ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const show = (d) => (Number.isFinite(d) ? `${d.toFixed(1)} d` : 'not yet');
const table = (title, head, rows) => {
  console.log(`\n### ${title}\n\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|`);
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
};
const count = (xs, f) => xs.filter(f).length;

const groups = sets.map((s) => {
  const all = s.prs.filter(usable);
  return { s, all, asked: all.filter((p) => !exempt(p)), ex: all.filter(exempt) };
});
groups.push({ s: { repo: '**All five**', prs: groups.flatMap((g) => g.s.prs), pooled: true }, ...Object.fromEntries(['all', 'asked', 'ex'].map((k) => [k, groups.flatMap((g) => g[k])])) });
const merged = (p) => p.state === 'MERGED';
const closed = (p) => p.state === 'CLOSED';
const open = (p) => p.state === 'OPEN';

table('Who would have been asked, and what happened', ['Project', 'Asked', 'Asked: merged', 'closed', 'open', 'Exempt: merged', 'closed', 'open'],
  groups.map(({ s, all, asked, ex }) => [s.repo, pct(asked.length, all.length), ...[asked, ex].flatMap((g) => [merged, closed, open].map((f) => pct(count(g, f), g.length)))]));

table('Asked group: no close or merge within the window', ['Project', '3 days', '14 days', 'Median to first decision', 'Exempt: 3 days', 'Exempt: 14 days', 'Exempt median'],
  groups.map(({ s, asked, ex }) => [s.repo, ...[asked, ex].flatMap((g) => [pct(count(g, (p) => days(p) > 3), g.length), pct(count(g, (p) => days(p) > 14), g.length), show(median(g.map(days)))])]));

table('Closed without merging: who closed it', ['Project', 'Group', 'Closed', 'by the author', 'by a bot', 'by someone else', 'unknown', 'closed by a commit (may have landed)'],
  groups.flatMap(({ s, asked, ex }) => [['asked', asked], ['exempt', ex]].map(([name, g]) => {
    const c = g.filter(closed);
    return [s.repo, name, c.length, ...['author', 'bot', 'other', 'unknown'].map((w) => count(c, (p) => p.closedBy === w)), count(c, (p) => p.closedByCommit)];
  })));

table('Checks on the method', ['Project', 'Rows', 'Dropped (author gone or hidden)', 'Oldest opened', 'Newest opened', 'Asked authors', 'Asked, not a trusted bot but a bot', 'Asked if only merged PRs count', 'Asked if today\'s label were used', 'Team today, nothing merged before', 'Merged before, label still not exempt'],
  groups.filter((g) => !g.s.pooled).map(({ s, all, asked }) => [s.repo, s.prs.length, s.prs.length - all.length, s.prs.at(-1).created.slice(0, 10), s.prs[0].created.slice(0, 10),
    new Set(asked.map((p) => p.author)).size, count(asked, (p) => p.bot),
    pct(count(all, (p) => !team(p) && !(p.priorMerged > 0)), all.length),
    pct(count(all, (p) => !p.trustedBot && ![...TEAM, 'CONTRIBUTOR'].includes(p.assocNow)), all.length),
    count(all, (p) => !p.trustedBot && team(p) && p.priorMerged === 0),
    count(all, (p) => p.priorMerged > 0 && !team(p) && p.assocNow !== 'CONTRIBUTOR')]));

// Labels the projects themselves put on the pull request. Looked at after the results were known.
const MARKS = { 'godotengine/godot': 'spam', 'astral-sh/uv': 'bot:ai-policy-close', 'matplotlib/matplotlib': 'status: autoclose candidate', 'python/cpython': 'AI-guidelines-not-met' };
table('Labels put on by the projects themselves', ['Project', 'Label', 'Asked', 'Exempt'],
  groups.filter((g) => MARKS[g.s.repo]).map(({ s, asked, ex }) => {
    const has = (p) => p.labels.includes(MARKS[s.repo]);
    return [s.repo, MARKS[s.repo], pct(count(asked, has), asked.length), pct(count(ex, has), ex.length)];
  }));

// Two rules added to the bot because of this study, replayed on the asked group. Chosen after seeing the results.
const pooled = groups.at(-1).asked;
const outcome = (g) => [g.length, ...[merged, closed, open].map((f) => count(g, f)), count(g, (p) => p.labels.includes('spam') || p.labels.includes('bot:ai-policy-close'))];
const rows = [['Asked by the old rules', ...outcome(pooled)]];
const file = new URL('elsewhere.json', import.meta.url);
if (existsSync(file)) {
  const elsewhere = JSON.parse(readFileSync(file, 'utf8'));
  const spared = groups.slice(0, -1).flatMap(({ s, asked: g }) => g.filter((p) => elsewhere[`${s.repo}#${p.n}`] >= 3));
  rows.push(['Spared: 3 or more merged elsewhere', ...outcome(spared)], ['Still asked', ...outcome(pooled.filter((p) => !spared.includes(p)))]);
}
const waitingBefore = (p, g) => count(g, (o) => o.author === p.author && o.n < p.n && !(o.closed && Date.parse(o.closed) <= Date.parse(p.created)));
rows.push(['Opened while an earlier one of theirs was still open', ...outcome(groups.slice(0, -1).flatMap(({ asked: g }) => g.filter((p) => waitingBefore(p, g) > 0)))]);
table('Rules added because of this study', ['Group', 'Pull requests', 'Merged', 'Closed', 'Open', "Project's own spam or AI-policy label"], rows);
