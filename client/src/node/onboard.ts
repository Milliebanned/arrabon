import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError } from "../errors.js";

export const APP_URL = "https://milliebanned.github.io/arrabon/app/";
export const GUIDE_URL = "https://milliebanned.github.io/arrabon/docs/";

/** The clone this command was built in: client/src/node and client/dist/node are both three levels down. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONFIG = ".github/arrabon.json";
const WORKFLOWS = ["arrabon.yml", "arrabon-pr.yml"];

/** Refuse before anything is signed when the files could not be written afterwards. */
export function checkProjectFolder(dir: string): void {
  if (!existsSync(join(dir, ".git"))) throw new ConfigError("This is not the main folder of a git project. Open your project's folder first (cd path/to/project), then run this again.");
  if (existsSync(join(dir, CONFIG))) throw new ConfigError(`${CONFIG} already exists here, so this project is already set up. To change the deposit, use "arrabon update-repo".`);
}

/** Write the project's rules and the bot's workflows. Files that are already there are kept. Returns the paths written. */
export function writeProjectFiles(dir: string, rules: { contract: string; repo: string; maintainer: string; token: string }, today: Date): string[] {
  const file = {
    version: 1,
    network: "testnet",
    contract: rules.contract,
    repo: rules.repo,
    maintainer: rules.maintainer,
    token: rules.token,
    enforceFrom: today.toISOString().slice(0, 10), // older submissions never need a deposit
    graceHours: 24,
    helpUrl: APP_URL,
  };
  const wanted: [string, string][] = [
    [CONFIG, JSON.stringify(file, null, 2) + "\n"],
    ...WORKFLOWS.map((w): [string, string] => [`.github/workflows/${w}`, readFileSync(join(ROOT, "action/examples", w), "utf8").replace(/^# Copy to .*\n/, "")]),
  ];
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

/** Locking a deposit has cost at most 0.04 XLM; this leaves room without letting fees outgrow the deposits. */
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
