#!/usr/bin/env node
// Starts the Arrabon page on this computer: node scripts/demo.mjs
// Installs and builds what is missing, then serves web/dist. Needs Node 22.12+ and an internet connection.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Node 22.12 or newer is needed; this is ${process.versions.node}.`);
  process.exit(1);
}
const npm = (dir, ...args) => execFileSync("npm", args, { cwd: join(root, dir), stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });

for (const dir of ["client", "web"]) {
  if (existsSync(join(root, dir, "node_modules"))) continue;
  console.log(`Installing ${dir}/ (first run only)...`);
  npm(dir, "ci", "--no-audit", "--no-fund", "--loglevel=error");
}
console.log("Building the page...");
npm("web", "run", "build");

const FILES = ["index.html", "fonts.css", "sans.woff2", "serif.woff2", "hero.webp", "landing.css", "motion.css", "landing.js", "scenes.js", "app/index.html", "docs/index.html", "docs.css", "docs.js", "main.js", "style.css", "icon.svg"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const name = new URL(req.url, "http://localhost").pathname.slice(1).replace(/^$|\/$/, "$&index.html");
  if (name === "app" || name === "docs") return res.writeHead(301, { location: `/${name}/` }).end();
  if (!FILES.includes(name)) return res.writeHead(404).end("Not found");
  res.writeHead(200, { "content-type": `${TYPES[extname(name)]}; charset=utf-8`, "cache-control": "no-store" }).end(readFileSync(join(root, "web/dist", name)));
});
const wanted = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? "127.0.0.1"; // this computer only; HOST=0.0.0.0 makes it reachable from outside a container
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  if (process.env.PORT) {
    console.error(`Port ${wanted} is already in use. Choose another one with PORT, or leave PORT out.`);
    process.exit(1);
  }
  server.listen(0, host); // the usual port is taken: any free one will do
});
server.on("listening", () => console.log(`\nOpen http://localhost:${server.address().port} and press "Launch app", then "Lock a test deposit".\nPress Ctrl+C to stop.`));
server.listen(wanted, host);
