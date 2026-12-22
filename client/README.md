# Submission Bond client

TypeScript client library, the `bondctl` command line and the `bond-mcp` MCP server for the
Submission Bond Soroban contract (`../contracts/bond`). Interface rules (bond id, marker, config
file, network constants) are in `../docs/SPEC.md`.

**Test funds only.** Version 1 targets Stellar **testnet**. The bond token is a test token issued
by this project, not real USDC. Nothing here moves real money.

Status: a live contract did not exist when this package was written. Everything below that touches
the chain was exercised only against an in-memory test double (`test/test-double-transport.ts`) and
read-only RPC calls (see "What was verified").

## Install

Requires Node 20 or newer.

```sh
cd client
npm install
npm run build
npm link            # optional: puts bondctl and bond-mcp on your PATH
```

Without linking, run `node dist/cli.js ...` and `node dist/mcp.js`.

## Configuration

| Setting | Flag | Environment variable | Default |
|---|---|---|---|
| Contract id | `--contract` | `BOND_CONTRACT` | none (required) |
| Soroban RPC | `--rpc-url` | `BOND_RPC_URL` | `https://soroban-testnet.stellar.org` |
| Network | `--network` | `BOND_NETWORK` | `testnet` (the only supported value) |
| Maintainer address | `--maintainer G...` or `--config <path>` | `BOND_MAINTAINER` | none (required for `status`, `post`, `bump --repo`) |
| Secret key | `--key-file <path>` | `BOND_SECRET_KEY` | none |
| Spending cap | none | `BOND_MAX_AMOUNT` | 3 x the repo minimum |
| Expected token (MCP) | none | `BOND_TOKEN` | none; if set, `post_bond` refuses any other token |

Amounts are decimal tokens with up to 7 decimals (`1.5` is `15000000` units).
Repository rules are stored under the key (repo, maintainer), so every read and `post` needs the maintainer address.
Repo names are canonical lowercase on-chain (`a-z 0-9 - _ .`, exactly one `/`, 3-100 characters). The client lowercases
the name before every contract call and rejects anything else.
`--config <path>` reads a repo's `.github/submission-bond.json` (spec section 5) and takes repo, maintainer, token and
contract from it; it conflicts with a contradicting `--repo` or `--maintainer`, which is an error.

## Commands

All commands accept `--json`. Commands that sign accept `--dry-run`, which simulates and submits nothing.
Exit codes: `0` ok, `1` error, `2` usage error, `3` `check` found no usable bond.

```sh
export BOND_CONTRACT=C...            # deployed contract
export BOND_SECRET_KEY=S...          # or: --key-file ./key.txt (chmod 600)
```

| Command | Signs | What it does |
|---|---|---|
| `bondctl register --repo owner/name --token C... --min-amount 10 --timeout 7d` | yes (becomes maintainer) | registers a repo's rules. `--timeout` is seconds or `30m`/`24h`/`7d`, 60 s to 90 days |
| `bondctl update-repo --repo owner/name --min-amount 10 --timeout 7d [--inactive]` | yes (maintainer) | changes rules for future bonds |
| `bondctl status <repo> --maintainer G...` | no | prints the repo's rules |
| `bondctl post --repo owner/name --maintainer G... --login <github-login> [--amount 10] [--max-lockup 7d] [--nonce <hex>]` (or `--config <path>`) | yes (payer, also the transaction source and fee payer) | reads the repo's token and window, prints them, then signs `post_bond` naming that token and window as the longest lock-up you accept; prints the `Bond-Nonce:` line to paste |
| `bondctl check --repo owner/name --login <github-login> --nonce <hex>` | no | derives the bond id and reports the bond, its label and problems |
| `bondctl accept <bond-id>` | yes (maintainer) | refunds the payer; refuses locally if your key is not the bond's maintainer |
| `bondctl slash <bond-id>` | yes (maintainer) | sends the deposit to the maintainer |
| `bondctl claim-timeout <bond-id>` | yes (fee payer only) | after the deadline, refunds the payer; anyone may call it |
| `bondctl bump --repo owner/name --maintainer G...` or `--bond <bond-id>` | yes (fee payer only) | extends storage lifetime (a bond: to its deadline plus 2 days; repo rules: about 8 days) |

### What `post` pins

The payer's signature covers the repo, the maintainer, the token and `max_timeout_secs`. `post` fills them from the
contract state it has just read and prints them before signing, so a rule change between your read and your signature
fails with `LockupTooLong` or `TokenMismatch` instead of locking your funds on other terms. `--max-lockup` overrides the
lock-up you accept (it must be at least the repo's window, or the post is refused locally). With `--config`, a token in the
file that differs from the on-chain token also stops the post. The payer is the transaction source account, so its
signature covers the token transfer made inside the contract call; there is no separate fee payer.

### Example output

The blocks below were produced by running the real CLI code against the test double
(`test/test-double-transport.ts`), not against a live contract. Addresses and the transaction hash
are placeholders from the double.

```text
$ bondctl post --maintainer G... --repo acme/widgets --login octocat --nonce 00112233445566778899aabbccddeeff
repo:        acme/widgets                      (stderr)
maintainer:  G...                              (stderr)
token:       C...                              (stderr)
payer:       G... (signs and pays)             (stderr)
amount:      1.0000000                         (stderr)
lock-up:     window 604800s, you accept at most 604800s   (stderr)
submitting; keep this line in case confirmation is slow: Bond-Nonce: 00112233445566778899aabbccddeeff   (stderr)
bond posted by G...
amount:  1.0000000 (test token C...)
bond id: d8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0
transaction: <64 hex chars>
explorer:    https://stellar.expert/explorer/testnet/tx/<64 hex chars>

Paste this line into your issue or pull request:
Bond-Nonce: 00112233445566778899aabbccddeeff
```

The lines marked `(stderr)` go to stderr before signing, so the token and maintainer are never hidden and the nonce
survives if confirmation is slow. (The `(stderr)` tags are annotations added here, not program output.)

```text
$ bondctl check --repo acme/widgets --login octocat --nonce 00112233445566778899aabbccddeeff
bond id: d8d98516...
label:   bond:posted
status:  Open
amount:  1.0000000
deadline: 2023-11-21T22:13:20.000Z
note: reuse of a nonce by an earlier issue/PR is checked by the GitHub Action, not here.
```

Labels follow spec section 6: `bond:posted` (Open), `bond:accepted`, `bond:slashed`, `bond:expired` (TimedOut),
`bond:required` (no bond). `check` verifies spec section 6 steps 2 to 4 (bond exists, repo and maintainer match,
amount covers the minimum). It cannot detect a nonce reused by an earlier issue; that needs GitHub and is the Action's job.

`--json` prints one object, `{"ok":true,...}` on success and `{"ok":false,"error":{"name","message","code"?}}` on failure.
Amounts in JSON are strings of smallest units.

Contract errors 1 to 13 are translated (11 `TokenMismatch`, 12 `LockupTooLong`, 13 `UnsupportedToken` included), for example `BondNotFound`: "No bond with this id exists. Check the repo,
GitHub login and nonce; the bond id depends on all three."

## MCP server for agents

`bond-mcp` speaks MCP over stdio and offers three tools:

| Tool | Effect |
|---|---|
| `get_repo_rule(repo, maintainer?)` | read-only: minimum, window, token, maintainer, active |
| `post_bond(repo, github_login, amount?, maintainer?)` | **moves test funds**: signs with `BOND_SECRET_KEY`, pins the token and window it just read, returns the `Bond-Nonce:` line, maintainer, token, transaction hash and explorer link |
| `check_bond(repo, github_login, nonce)` | read-only: bond status, label, amount, deadline |

`post_bond` refuses an amount above the cap (`BOND_MAX_AMOUNT`, default 3 x the repo minimum) before it loads the
key, and refuses amounts below the repo minimum. An invalid `BOND_MAX_AMOUNT` makes it refuse instead of ignoring the cap.
`maintainer` is required unless `BOND_MAINTAINER` is set. If `BOND_MAINTAINER` is set, a different `maintainer`
argument is refused, so a prompt cannot redirect the agent to another maintainer. Set `BOND_TOKEN` to refuse any token but
the one you expect. The agent's key is read from the environment of the MCP process only; it is never a tool argument.

Client configuration (Claude Desktop style `mcpServers`):

```json
{
  "mcpServers": {
    "submission-bond": {
      "command": "node",
      "args": ["/absolute/path/to/submission-bond/client/dist/mcp.js"],
      "env": {
        "BOND_CONTRACT": "C...",
        "BOND_MAINTAINER": "G...",
        "BOND_TOKEN": "C...",
        "BOND_SECRET_KEY": "S...",
        "BOND_MAX_AMOUNT": "5"
      }
    }
  }
}
```

Use a dedicated testnet key with a small balance for an agent.

## Library

```ts
import { createStellarClient, signerFromSecret } from "submission-bond-client";

const client = createStellarClient({ contract: "C..." });          // reads BOND_* env for the rest
const rules = await client.getRepo("acme/widgets", "G...maintainer");
const signer = signerFromSecret(process.env.BOND_SECRET_KEY!);
const posted = await client.postBond(signer, { repo: "acme/widgets", maintainer: "G...maintainer", githubLogin: "octocat" });
console.log(posted.marker, posted.explorerUrl);
```

Exports: `deriveBondId`, `newNonce`, `formatMarker`, `parseMarker`, `parseAmount`, `formatAmount`, `resolveCap`,
`enforceCap`, `canonicalRepo`, `parseRepoConfigFile`, `loadRepoConfigFile`, `BondClient` (`getRepo(repo, maintainer)`, `getBond`, `checkBond`, `registerRepo`, `updateRepo`, `postBond`, `accept`,
`slash`, `claimTimeout`, `bumpBond`, `bumpRepo(signer, repo, maintainer)`), `StellarTransport`, the `Transport` interface, `txExplorerUrl`,
`ContractError` and the other typed errors. Write calls are simulated, assembled, signed, submitted and polled until
`SUCCESS`, `FAILED` or a 60 s timeout (`TransactionError`, which carries the hash so you can look it up).

## Security notes

- Secret keys are read only from `BOND_SECRET_KEY` or `--key-file`. Flags such as `--secret` are rejected, so a key never lands in shell history or `ps`.
- The tool never writes a key to disk and never logs it. Error messages for a malformed key do not repeat it. `bondctl` warns if a key file is readable by other users.
- Use a dedicated testnet account for agents and set `BOND_MAX_AMOUNT`. The cap is enforced in the MCP server, so a prompt cannot raise it.
- A bond is bound to the GitHub login inside the hash, but the contract cannot prove who owns a GitHub repository. Anyone can register any name under their own address, so read the maintainer and token from the repo's own `.github/submission-bond.json` (`--config`) and check the printed token and maintainer before signing.
- Only HTTPS RPC URLs are accepted (plain HTTP only for localhost).

## Development

```sh
npm run typecheck
npm test            # node:test via tsx, no network
npm run build
```

Tests cover the bond id vector, nonce shape, marker parsing, error mapping, amount and cap logic, CLI argument
validation and output, and the MCP tool schemas and behaviour (through an in-memory MCP client). Network code sits behind
the `Transport` interface; the only double is `test/test-double-transport.ts`, which is not part of the published build.

## What was verified

- Typecheck, build and all tests pass.
- Read-only: `getHealth` on the testnet RPC returned `healthy`; a `get_repo` simulation against a contract id that does not exist returned the "No contract found" error, which shows the read path reaches the RPC without needing a funded account.
- The `bond-mcp` stdio process was started and queried with the MCP SDK client: tool listing and error replies work.
- **Verified live on testnet (2026-12-22)** against the contract in `deployments.json`: `status` (decoding a real `get_repo`),
  `post` (read rules, pin token and window, sign, submit, poll), `check` (decoding a real `get_bond`), `accept`, `slash`,
  `claim-timeout` (refused while the window was open, accepted after it), a refused late `accept`, and the `bond-mcp`
  server driven over stdio by an MCP client (`scripts/mcp-demo.mjs`, output in `evidence/mcp-demo.log`). Transaction hashes
  are in `deployments.json`.
- Also verified live: `register`, `update-repo`, `bump --repo` and `bump --bond`.
- **Not verified live:** a hostile or fee-charging token against the client (the contract's refusal is tested in Rust only).
