// Builds the landing page and the app (app/) into web/dist. No framework, no server code.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
if (!existsSync(join(root, "../client/node_modules/@stellar/stellar-sdk"))) {
  console.error("Run `npm ci` in client/ first (or use `node scripts/demo.mjs` from the repo root, which does everything).");
  process.exit(1);
}
rmSync(join(root, "dist"), { recursive: true, force: true });
mkdirSync(join(root, "dist"));
await build({
  entryPoints: [join(root, "src/main.ts"), join(root, "src/landing.ts"), join(root, "src/scenes.ts"), join(root, "src/docs.ts"), join(root, "src/sculptor.ts")],
  outdir: join(root, "dist"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  define: { global: "globalThis" },
  loader: { ".yml": "text" }, // the bot's example workflows, offered on the setup page
  legalComments: "eof",
  logLevel: "warning",
});
for (const f of ["index.html", "fonts.css", "hero.webp", "landing.css", "motion.css", "app/index.html", "docs/index.html", "docs.css", "style.css", "icon.svg"]) cpSync(join(root, "src", f), join(root, "dist", f));
const fonts = join(root, "node_modules/@fontsource-variable");
cpSync(join(fonts, "instrument-sans/files/instrument-sans-latin-wght-normal.woff2"), join(root, "dist/sans.woff2"));
cpSync(join(fonts, "fraunces/files/fraunces-latin-opsz-normal.woff2"), join(root, "dist/serif.woff2"));

// Browsers may keep a file for ten minutes. Naming each script and style by its content means a new page never runs old code.
for (const page of ["index.html", "app/index.html", "docs/index.html"]) {
  const file = join(root, "dist", page);
  const html = readFileSync(file, "utf8").replace(/(<(?:script|link)\b[^>]*\b(?:src|href)=")([^":]+\.(?:js|css))"/g, (_, before, path) => {
    const hash = createHash("sha256").update(readFileSync(join(dirname(file), path))).digest("hex").slice(0, 10);
    return `${before}${path}?v=${hash}"`;
  });
  writeFileSync(file, html);
}
