#!/usr/bin/env node
// Starts the Arrabon page on this computer: node scripts/demo.mjs
// Installs and builds what is missing, then serves web/dist. Needs Node 22.12+ and an internet connection.
// With --check it opens every page itself, checks our transactions on Stellar, prints the result and exits (0 = works).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Node 22.12 or newer is needed; this is ${process.versions.node}.`);
  process.exit(1);
}
const check = process.argv.includes("--check");
const wanted = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(wanted) || wanted < 0 || wanted > 65535) {
  console.error("PORT must be a whole number from 0 to 65535.");
  process.exit(1);
}

const npm = (dir, ...args) => {
  // A dropped connection stops an install. npm keeps what it has downloaded, so trying again picks up from there.
  for (let left = args[0] === "ci" ? 2 : 0; ; left--) {
    try {
      execFileSync("npm", args, { cwd: join(root, dir), stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
      return;
    } catch {
      if (left > 0) {
        console.log("That did not finish. Trying again...");
        continue;
      }
      console.error(`\n"npm ${args[0]}" did not finish in ${dir}/. Check the internet connection and the message above, then run this again.`);
      process.exit(1);
    }
  }
};

/** npm writes this file last, so it is missing after an interrupted install and older than the lock file after an update. */
const installed = (dir) => {
  // A folder copied or mounted from another kind of computer has the wrong build tool in it.
  if (dir === "web" && !existsSync(join(root, "web/node_modules/@esbuild", `${process.platform}-${process.arch}`))) return false;
  const done = join(root, dir, "node_modules/.package-lock.json");
  return existsSync(done) && statSync(done).mtimeMs > statSync(join(root, dir, "package-lock.json")).mtimeMs - 60_000; // "npm install" writes both
};
for (const dir of ["client", "web"]) {
  if (installed(dir)) continue;
  console.log(`Installing ${dir}/ (first run only)...`);
  npm(dir, "ci", "--include=dev", "--no-audit", "--no-fund", "--loglevel=error");
}
console.log("Building the page...");
npm("web", "run", "build");

// Everything the build made, held in memory: a second run that rebuilds cannot pull files away from this one.
const dist = join(root, "web/dist");
const files = new Map(
  readdirSync(dist, { recursive: true })
    .filter((f) => statSync(join(dist, f)).isFile())
    .map((f) => [f.split(sep).join("/"), readFileSync(join(dist, f))]),
);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const name = req.url.split("?")[0].slice(1).replace(/^$|\/$/, "$&index.html");
  if (files.has(`${name}/index.html`)) return res.writeHead(301, { location: `/${name}/` }).end();
  const body = files.get(name);
  if (!body) return res.writeHead(404).end("Not found");
  res.writeHead(200, { "content-type": `${TYPES[extname(name)]}; charset=utf-8`, "cache-control": "no-store" }).end(body);
});
const host = process.env.HOST ?? "127.0.0.1"; // this computer only; HOST=0.0.0.0 makes it reachable from outside a container
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  if (process.env.PORT) {
    console.error(`Port ${wanted} is already in use. Choose another one with PORT, or leave PORT out.`);
    process.exit(1);
  }
  server.listen(0, host); // the usual port is taken: any free one will do
});
server.on("listening", async () => {
  const at = `http://localhost:${server.address().port}`;
  if (!check) return console.log(`\nOpen ${at} and press "Launch app", "Try it", then "Lock a test deposit".\nPress Ctrl+C to stop.`);
  const problems = await findProblems(`http://127.0.0.1:${server.address().port}`).catch((e) => [String(e.cause ?? e)]);
  console.log(problems.length === 0 ? "\nOK: every page and file loads, and the contract and our transactions are on Stellar testnet." : `\nNOT OK\n${problems.join("\n")}`);
  process.exit(problems.length === 0 ? 0 : 1);
});
server.listen(wanted, host);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0)); // also when it is a container's main process

/** Open each page and every local file it names, then check the contract and transactions on Stellar. */
async function findProblems(base) {
  const problems = [];
  const load = async (url) => {
    const res = await fetch(url);
    if (!res.ok) problems.push(`${res.status} ${url}`);
    return res.text();
  };
  for (const page of [...files.keys()].filter((f) => f.endsWith("index.html")).map((f) => `/${f.slice(0, -"index.html".length)}`)) {
    const html = await load(base + page);
    const local = [...html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^":]+)"/g)].map((m) => new URL(m[1], base + page));
    if (local.length === 0) problems.push(`${page} names no files`);
    await Promise.all(local.map(load));
  }
  try {
    execFileSync(process.execPath, [join(root, "scripts/verify-evidence.mjs")], { stdio: "pipe" });
  } catch (e) {
    problems.push(String(e.stdout || e.message).split("\n").filter((l) => /FAIL|!/.test(l)).join("\n") || "Stellar testnet could not be reached");
  }
  return problems;
}
