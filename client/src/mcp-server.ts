import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { checkBondInput, checkBondTool, getRepoRule, getRepoRuleInput, postBondInput, postBondTool, type AgentToolDeps, type ToolReply } from "./agent-tools.js";

const asResult = (r: ToolReply) => ({
  content: [{ type: "text" as const, text: JSON.stringify(r, null, 2) }],
  isError: !r.ok,
});

export const TOOL_DESCRIPTIONS = {
  get_repo_rule:
    "Read-only. Look up the Submission Bond rules a repository registered on the Stellar testnet contract: minimum deposit, decision window in seconds, the bond token, the maintainer address, and whether new bonds are accepted. Moves no funds and needs no key. Needs the maintainer's G... address (argument or BOND_MAINTAINER); fails with RepoNotFound if that (repo, maintainer) pair is not registered.",
  post_bond:
    "WRITES TO THE BLOCKCHAIN AND MOVES TEST FUNDS. Locks a refundable deposit (a Stellar testnet test token, not real money) in the Submission Bond contract for one issue or pull request by the given GitHub login, signed with the agent's key from BOND_SECRET_KEY, which also pays the fee. The signature pins the repo, maintainer, token and the longest lock-up read from the contract just before signing. The deposit is refunded if the maintainer accepts or does not decide before the window ends, and goes to the maintainer if they judge the submission to be spam. Needs the maintainer address (argument or BOND_MAINTAINER; an argument that contradicts BOND_MAINTAINER is refused). Refuses amounts above the spending cap (BOND_MAX_AMOUNT, default 3x the repo minimum) and below the repo minimum. Returns the exact 'Bond-Nonce: ...' line that must be added to the issue or pull request body, plus the transaction hash and explorer link. Call get_repo_rule first and tell the user the amount before calling.",
  check_bond:
    "Read-only. Given a repo, GitHub login and nonce, derive the bond id and report whether a bond exists on the contract, its status (Open, Accepted, Slashed, TimedOut), amount and deadline, and the matching label (bond:posted, bond:accepted, bond:slashed, bond:expired, bond:required). Moves no funds and needs no key. It does not check whether the nonce was already used by another issue or pull request; the GitHub Action does that.",
} as const;

export function createMcpServer(deps: AgentToolDeps): McpServer {
  const server = new McpServer({ name: "submission-bond", version: "0.1.0" });
  server.registerTool(
    "get_repo_rule",
    { title: "Get repo bond rule", description: TOOL_DESCRIPTIONS.get_repo_rule, inputSchema: getRepoRuleInput, annotations: { readOnlyHint: true, openWorldHint: true } },
    async (args) => asResult(await getRepoRule(deps, args)),
  );
  server.registerTool(
    "post_bond",
    { title: "Post submission bond", description: TOOL_DESCRIPTIONS.post_bond, inputSchema: postBondInput, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } },
    async (args) => asResult(await postBondTool(deps, args)),
  );
  server.registerTool(
    "check_bond",
    { title: "Check bond", description: TOOL_DESCRIPTIONS.check_bond, inputSchema: checkBondInput, annotations: { readOnlyHint: true, openWorldHint: true } },
    async (args) => asResult(await checkBondTool(deps, args)),
  );
  return server;
}
