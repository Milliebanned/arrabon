// Builds the landing page and the app (app/) into web/dist. No framework, no server code.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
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
  entryPoints: [join(root, "src/main.ts"), join(root, "src/landing.ts")],
  outdir: join(root, "dist"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  define: { global: "globalThis" },
  legalComments: "none",
  logLevel: "warning",
});
for (const f of ["index.html", "landing.css", "app/index.html", "style.css", "icon.svg"]) cpSync(join(root, "src", f), join(root, "dist", f));
