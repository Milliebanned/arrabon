import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError } from "../errors.js";
import { PROJECT_CONFIG_PATH, projectFiles, type ProjectRules } from "../project-files.js";

export const GUIDE_URL = "https://arrabon.milliebanned.xyz/docs/";

/** How to run this command again: `arrabon` after "npm link", otherwise with node and the full path. */
export function commandName(script = process.argv[1] ?? ""): string {
  return /cli\.js$/.test(script) ? `node "${script}"` : "arrabon";
}

/** The clone this command was built in: client/src/node and client/dist/node are both three levels down. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Refuse before anything is signed when the files could not be written afterwards. */
export function checkProjectFolder(dir: string): void {
  if (!existsSync(join(dir, ".git"))) throw new ConfigError("This is not the main folder of a git project. Open your project's folder first (cd path/to/project), then run this again.");
  if (existsSync(join(dir, PROJECT_CONFIG_PATH))) throw new ConfigError(`${PROJECT_CONFIG_PATH} already exists here, so this project is already set up. To change the deposit, use "arrabon update-repo".`);
}

/** Write the project's rules and the bot's workflows. Files that are already there are kept. Returns the paths written. */
export function writeProjectFiles(dir: string, rules: ProjectRules, today: Date): string[] {
  const wanted = projectFiles(rules, today, (w) => readFileSync(join(ROOT, "action/examples", w), "utf8"));
  const written: string[] = [];
  for (const [path, text] of wanted) {
    const full = join(dir, path);
    if (existsSync(full)) continue;
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text, { flag: "wx" });
    written.push(path);
  }
  return written;
}

/** Locking a deposit has cost less than 0.06 XLM; this leaves room without letting fees outgrow the deposits. */
export const AGENT_MAX_FEE_XLM = "1";

/** What to paste into an AI tool so that it can use this clone's MCP server with this key and limit. */
export function agentSetup(keyFile: string, maxAmount: string, token?: string): { claude: string; config: object } {
  const server = join(ROOT, "client/dist/mcp.js");
  const env: Record<string, string> = { BOND_KEY_FILE: keyFile, BOND_MAX_AMOUNT: maxAmount, BOND_MAX_FEE: AGENT_MAX_FEE_XLM, ...(token ? { BOND_TOKENS: token } : {}) };
  return {
    claude: `claude mcp add arrabon --scope user ${Object.entries(env).map(([k, v]) => `-e "${k}=${v}"`).join(" ")} -- node "${server}"`,
    config: { mcpServers: { arrabon: { command: "node", args: [server], env } } },
  };
}
