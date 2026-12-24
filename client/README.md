# Arrabon client

Post, check and settle [Arrabon deposits](../README.md) from the command line (`arrabon`), from an [AI agent](#use-it-from-an-ai-agent-mcp)
(`arrabon-mcp`) or from code. Stellar **testnet only**: the tokens used have no value.

Needs Node 22.12 or newer. It is not published on npm, so build it from a clone:

```sh
git clone https://github.com/Milliebanned/arrabon && cd arrabon/client
npm ci && npm run build
npm link
```

`npm link` is optional. It puts `arrabon` and `arrabon-mcp` on your PATH; otherwise use `node dist/cli.js`.

## Post a bond

```sh
arrabon setup
arrabon post --repo owner/name --login your-github-login
```

`setup` makes a testnet key file and funds it with free test XLM. If the project asks for USDC, run `arrabon setup --token USDC` instead, so the account can hold it.

Free test USDC comes from [Circle's faucet](https://faucet.circle.com): choose Stellar Testnet and paste the account that
`setup` prints.

The deposit comes back if the maintainer accepts, or if nobody decides in time. If the maintainer marks it as spam, the
deposit is locked in the contract for good. Nobody receives it.

`post` shows the terms, asks before it signs, and prints a line such as
`Bond-Nonce: 00112233445566778899aabbccddeeff` to paste into the description of your issue or pull request.

* `arrabon status owner/name` shows a repo's terms and how its maintainer has settled earlier bonds.
* `post --dry-run` runs every check and signs nothing. With `--public-key G...` it needs no key at all.
* If `post` ends without a clear answer, it prints the nonce. Run it again with `--nonce <that nonce>`: you get the
  existing bond back if it landed, and never lock a second deposit.
* If nobody decides before the deadline, `arrabon claim-timeout <bond-id>` returns the deposit. Anyone may run it.

The key lives in `~/.arrabon/testnet.key`, readable only by you. To use another, pass `--key-file` or set
`BOND_KEY_FILE` or `BOND_SECRET_KEY`. Secrets are never accepted as arguments.

## Run a repo

`arrabon init --repo owner/name`, run in your project's folder, registers it and writes the GitHub files for you. An AI agent can do this for you: [the steps](../AGENTS.md#use-arrabon-as-an-agent). To register only:

```sh
arrabon register --repo owner/name --min-amount 5 --timeout 14d
```

The deposit token is XLM unless you pass `--token USDC` or another token contract (`--token C...`). It cannot be changed later. Then commit `.github/arrabon.json` (format:
[SPEC](../docs/SPEC.md), section 5) to your default branch.

To answer submissions, merge or label them on GitHub, then run:

```sh
arrabon settle --repo owner/name
```

It shows the list, asks once, then settles all of them. With `--dry-run` it only shows the list. Both need the key that `init` made.

A merged pull request or the label `accepted` returns the deposit. The label `spam` locks it. It reads GitHub without an account, up to 60
requests an hour; set `GITHUB_TOKEN` for more, or for a private repo. To settle one deposit, use `arrabon accept <bond-id>` or `arrabon slash <bond-id>`.

`slash` marks a submission as spam. The deposit is locked in the contract for good. Nobody receives it, not even you, and
it cannot be undone, so `slash`, `settle` and `post` ask before they sign. `--yes` or `--json` skips the question; without a terminal one of them is required.

`arrabon --help` lists every command and option. `--json` prints one object. Exit codes: 0 ok, 1 error, 2 usage,
3 when `check` finds no usable bond.

## Use it from an AI agent (MCP)

The quick way: `arrabon agent --max-amount 10` creates the agent's key and prints these settings with your own paths filled in
([guide](https://arrabon.milliebanned.xyz/docs/#agent)). By hand:

```json
{
  "mcpServers": {
    "arrabon": {
      "command": "node",
      "args": ["/absolute/path/to/arrabon/client/dist/mcp.js"],
      "env": {
        "BOND_KEY_FILE": "/absolute/path/to/agent.key",
        "BOND_MAX_AMOUNT": "10",
        "BOND_MAX_FEE": "1"
      }
    }
  }
}
```

Create the agent's own key with `arrabon setup --key-file /absolute/path/to/agent.key`. Tools: `get_repo_rule` and
`check_bond` (read-only) and `post_bond` (moves funds).

Text in a repo or issue can try to talk an agent into spending, so the limits live in the server's environment, where no
tool call can change them:

| Variable | Limit | Default |
|---|---|---|
| `BOND_MAX_AMOUNT` | one bond | none: without it `post_bond` refuses |
| `BOND_BUDGET_TOTAL` | all deposits ever posted, per token; refunds do not restore it | 5 x `BOND_MAX_AMOUNT` |
| `BOND_MAX_OPEN` | unsettled bonds at once | 3 |
| `BOND_TOKENS` | tokens it may pay with (`XLM`, `USDC` or `C...`, comma-separated) | `XLM` |
| `BOND_MAX_FEE` / `BOND_FEE_BUDGET` | network fee of one transaction / of all, in XLM | 100 / 5 x `BOND_MAX_FEE`; `arrabon agent` sets 1 |
| `BOND_ALLOW_DUPLICATES` | `1` allows several unsettled bonds for the same repo and login | off |
| `BOND_MAINTAINER` | only repos run by this maintainer | any |

What was spent is kept in `~/.arrabon/agent-state.json` (`BOND_STATE_FILE`), so restarting does not reset the
limits. Deleting that file does. Whoever can edit the environment, the state file or the key can bypass them, so keep
those out of the agent's reach and give it an account with little in it.

`node scripts/mcp-demo.mjs <owner/repo> <github-login>` drives the server with a fixed script. No AI model is involved.

## Use it from code

In Node, import `arrabon-client`. In a browser bundle, import `arrabon-client/browser`: the same library
without key files or environment variables.

```ts
import { createBondClient, externalSigner, loadRepoPolicy } from "arrabon-client/browser";

const client = createBondClient();
const { file, rules } = await loadRepoPolicy(client, "owner/name"); // the repo's own file, checked against the chain
const signer = externalSigner(address, wallet.signTransaction);      // Varial-style
const bond = await client.postBond(signer, {
  repo: file.repo, maintainer: file.maintainer, githubLogin: "octocat",
  expectedToken: rules.token, cap: rules.minAmount,
  onPrepared: (p) => showTerms(p), // before signing: amount, fee, nonce, hash; throw to cancel
});
console.log(bond.marker);
```

An error from `postBond` may carry `error.recovery` with the nonce, bond id, hash and what to do next.

## What it checks before signing

* **Contract.** Only the official contract (`OFFICIAL_CONTRACT_ID` in `src/constants.ts`) is trusted. If a repo's file names
  another one, the client stops. Only you can choose another, with `--contract` or `BOND_CONTRACT`. The file's `rpcUrl` is ignored.
* **Maintainer.** Read from the file on the repo's default branch on GitHub, never from issue text. GitHub may serve a
  copy a few minutes old.
* **Authority.** The simulated authorization must be exactly the intended call and, for a deposit, one transfer of that
  amount to the contract. Anything more is refused.
* **Terms.** The signature pins the token, amount and longest lock-up. The fee is shown and capped.

It cannot judge whether a maintainer is fair. A maintainer gains nothing by slashing, but can still do it for no good
reason, and the deposit is then gone. Look at the record in `arrabon status` first.

## Development

`npm run typecheck`, `npm test` (no network) and `npm run build`. The tests run the real transport, signing and CLI code
against a small JSON-RPC server on localhost, `test/rpc-server-double.ts`, which is not part of the build.
