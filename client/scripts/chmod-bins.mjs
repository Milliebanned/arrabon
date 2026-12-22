import { chmodSync } from "node:fs";
for (const f of ["dist/cli.js", "dist/mcp.js"]) chmodSync(f, 0o755);
