import { APP_PAGES, appPage, appPath } from "../pages.mjs";
import { taskPage } from "../src/forward.js";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { depositToPay, duration, newFileUrl, newIssueUrl, prefillFrom, record, stageOf, decimal } from "../src/format.js";
import { fill, projectFrom } from "../src/guide.js";
import { carve, shapes } from "../src/sculpt.js";
import { projectFiles } from "../../client/src/browser.js";
import { Store } from "../src/store.js";

const kv = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const names = Object.keys(APP_PAGES) as (keyof typeof APP_PAGES)[];
const ID = "ab".repeat(32);

test("amounts and durations read naturally", () => {
  assert.deepEqual([decimal(50_000_000n), decimal(12_500_000n), decimal(1n), decimal(99_999_000_000_0n)], ["5", "1.25", "0.0000001", "99,999"]);
  assert.deepEqual([duration(1), duration(60), duration(3600), duration(86_400), duration(259_200), duration(-5)], ["1 second", "60 seconds", "60 minutes", "24 hours", "3 days", "0 seconds"]);
});

test("an open deposit past its deadline is due, exactly at the deadline too", () => {
  const b = { status: "Open" as const, deadline: 100n };
  assert.deepEqual([stageOf(b, 99.9), stageOf(b, 100), stageOf({ ...b, status: "Slashed" }, 200)], ["waiting", "due", "slashed"]);
});

test("the track record counts open deposits", () => {
  assert.equal(record({ posted: 5, accepted: 2, slashed: 1, timedOut: 1 }), "5 deposits: 2 accepted, 1 marked as spam, 1 refunded after no answer, 1 open");
});

test("links can only prefill well-formed values", () => {
  assert.deepEqual(prefillFrom("?repo=Acme/Widgets&login=Octocat&item=4"), { repo: "acme/widgets", login: "Octocat", item: 4 });
  assert.deepEqual(prefillFrom(`?bond=${ID.toUpperCase()}`), { bond: ID });
  assert.deepEqual(prefillFrom("?repo=a/b/c&login=<img>&item=-1&bond=zz"), {});
  assert.equal(prefillFrom("?repo=a/b&item=4&amount=12.5").amount, 125_000_000n);
  for (const bad of ["-5", "1e9", "", "0x10", "1.", "9999999999"]) assert.equal(prefillFrom(`?repo=a/b&item=4&amount=${bad}`).amount, undefined, bad);
  assert.equal(prefillFrom("?repo=a/b&amount=5").amount, undefined, "an amount belongs to one submission");
  assert.deepEqual(prefillFrom("?item=4"), {}, "an item without its project means nothing");
});

test("the new issue link escapes the marker into the body", () => {
  const u = new URL(newIssueUrl("acme/widgets", "Bond-Nonce: 00"));
  assert.equal(u.origin + u.pathname, "https://github.com/acme/widgets/issues/new");
  assert.match(u.searchParams.get("body")!, /\nBond-Nonce: 00\n$/);
});

test("a pending nonce is kept per contract, payer, project and login, until cleared", () => {
  const s = new Store(kv());
  s.pending("C", "G", "a/b", "Octocat").set("n1");
  assert.equal(s.pending("C", "G", "a/b", "octocat").get(), "n1");
  assert.equal(s.pending("C2", "G", "a/b", "octocat").get(), undefined);
  s.pending("C", "G", "a/b", "octocat").clear();
  assert.equal(s.pending("C", "G", "a/b", "octocat").get(), undefined);
});

test("damaged storage is ignored, deposits are not listed twice", () => {
  const bad = kv();
  bad.setItem("arrabon.deposits", '{"x":');
  assert.deepEqual(new Store(bad).deposits(), []);
  const s = new Store(kv());
  const d = { bondId: ID, repo: "a/b", login: "o", nonce: "n", at: 1 };
  s.addDeposit(d);
  s.addDeposit({ ...d, at: 2 });
  assert.deepEqual(s.deposits().map((x) => x.at), [2]);
});

test("the pages allow no inline code, the app only the three hosts it needs, the front page none", () => {
  const front = readFileSync(new URL("../src/index.html", import.meta.url), "utf8");
  for (const [html, hosts] of [[front, 0], ...names.map((n) => [appPage(n), 3] as const)] as const) {
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    assert.doesNotMatch(csp, /unsafe|\*/);
    assert.equal(csp.split("https://").length - 1, hosts);
    assert.doesNotMatch(html, /\son\w+=|style=/);
  }
});

test("a link can raise the deposit to what the bot may ask, and no further", () => {
  assert.deepEqual([undefined, 0n, 4n, 5n, 10n, 80n, 81n].map((a) => depositToPay(5n, a)), [5n, 5n, 5n, 5n, 10n, 80n, 5n]);
});

test("the bot's links, and those from when the app was one page, arrive at the page for that task", () => {
  assert.equal(taskPage("?repo=a%2Fb&login=c&item=9", "#post"), "post/?repo=a%2Fb&login=c&item=9");
  assert.equal(taskPage("?bond=ff", "#check"), "check/?bond=ff");
  for (const name of names.filter((n) => n !== "index")) assert.equal(taskPage("", `#${name}`), `${name}/`);
  assert.equal(taskPage("", ""), undefined);
  assert.equal(taskPage("?utm_source=x", "#how"), undefined);
});

test("the guide's commands only ever contain plain values", () => {
  const ok = { repo: "https://github.com/Acme/Widgets.git", amount: "7.5", token: "USDC", days: "14" };
  assert.deepEqual(fill(ok), { repo: "Acme/Widgets", amount: "7.5", token: "USDC", days: "14" });
  assert.deepEqual(fill({ repo: "a/b; rm -rf ~", amount: "$(id)", token: "`x`", days: "99" }), { repo: "owner/name", amount: "5", token: "XLM", days: "14" });
});

test("every link inside the site's pages leads somewhere", () => {
  const page = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
  const pages: Record<string, string> = { "": page("index.html"), "docs/": page("docs/index.html") };
  for (const n of names) pages[appPath(n).replace("index.html", "")] = appPage(n);
  for (const [at, html] of Object.entries(pages))
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      if (/^https:/.test(href!) || href === "#") continue;
      const u = new URL(href!, `https://x/${at}`);
      const to = pages[u.pathname.slice(1)];
      assert.ok(to !== undefined, `${at} links to ${href}`);
      if (u.hash) assert.ok(to.includes(`id="${u.hash.slice(1)}"`), `${at} links to ${href}`);
    }
});

test("the two figures on the front page are whole: no holes, feet on the ground, equally tall", () => {
  for (const shape of [shapes.human(), shapes.agent()]) {
    const { position, index } = carve(shape, 0.06);
    const uses = new Map<string, number>();
    for (let i = 0; i < index.length; i += 3)
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
        const edge = [index[i + a]!, index[i + b]!].sort((x, y) => x - y).join();
        uses.set(edge, (uses.get(edge) ?? 0) + 1);
      }
    assert.ok(index.length > 3000 && [...uses.values()].every((n) => n % 2 === 0));
    const heights = position.filter((_, i) => i % 3 === 1);
    assert.ok(Math.abs(heights.reduce((a, b) => Math.min(a, b))) < 0.05 && Math.abs(heights.reduce((a, b) => Math.max(a, b)) - 3.53) < 0.05);
  }
});

test("the setup form accepts a pasted GitHub address and refuses anything it would have to guess", () => {
  const ok = { repo: " https://github.com/Acme/Widgets.git ", amount: "7.5", token: "USDC", days: "14", branch: "main" };
  assert.deepEqual(projectFrom(ok), { repo: "acme/widgets", branch: "main", minAmount: 75_000_000n, token: "USDC", timeoutSecs: 1_209_600n });
  assert.equal(projectFrom({ ...ok, branch: "release/1.0" }).branch, "release/1.0");
  for (const bad of [{ repo: "acme" }, { repo: "a/b/c" }, { amount: "0" }, { amount: "-1" }, { amount: "" }, { days: "0" }, { days: "31" }, { days: "1.5" }, { branch: "" }, { branch: "../x" }, { branch: "a?b" }])
    assert.throws(() => projectFrom({ ...ok, ...bad }), JSON.stringify(bad));
});

test("the setup page hands over the bot's own example files, whole", () => {
  const example = (w: string) => readFileSync(new URL(`../../action/examples/${w}`, import.meta.url), "utf8");
  const files = projectFiles({ contract: "C1", repo: "acme/widgets", maintainer: "G1", token: "C2" }, new Date("2026-12-24T08:00:00Z"), example);
  assert.deepEqual(files.map(([path]) => path), [".github/arrabon.json", ".github/workflows/arrabon.yml", ".github/workflows/arrabon-pr.yml"]);
  const config = JSON.parse(files[0]![1]);
  assert.deepEqual([config.maintainer, config.repo, config.enforceFrom], ["G1", "acme/widgets", "2026-12-24"]);
  for (const [path, text] of files) {
    const u = new URL(newFileUrl("acme/widgets", "main", path, text));
    assert.equal(u.pathname, "/acme/widgets/new/main");
    assert.deepEqual([u.searchParams.get("filename"), u.searchParams.get("value")], [path, text]);
    assert.ok(u.href.length < 7000, `${path}: the link must stay short enough for GitHub`);
  }
});

test("a built page names its scripts and styles by content, so it never runs an older version's code", { skip: !existsSync(new URL("../dist/app/index.html", import.meta.url)) }, () => {
  for (const page of ["index.html", "docs/index.html", ...names.map(appPath)]) {
    const html = readFileSync(new URL(`../dist/${page}`, import.meta.url), "utf8");
    const local = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^":]+\.(?:js|css)[^"]*)"/g)].map((m) => m[1]!);
    assert.ok(local.length >= 2 && local.every((u) => /\?v=[0-9a-f]{10}$/.test(u)), `${page}: ${local.join(" ")}`);
  }
});
