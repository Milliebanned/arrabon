# AGENTS.md

Instructions for AI coding agents and for judges who want to build and run this repo by hand.
Everything here was run on the machine that produced this repo; where something was not run, it says so.

## How to run

Needs Node 22.12 or newer, Git and an internet connection. No environment variables, wallet, account or key.

```sh
git clone https://github.com/Milliebanned/arrabon
cd arrabon
node scripts/demo.mjs
```

It installs, builds and serves the website. Open the address it prints (normally `http://localhost:4173`), press "Launch app", then
"Lock a test deposit". Set `PORT` to use another port, and `HOST=0.0.0.0` inside a container. Live version: https://milliebanned.github.io/arrabon/app/

## What this repo is

Arrabon: a Soroban contract that holds a refundable deposit from the author of an issue or pull request,
a GitHub Action that checks for it, a web page, and a client library with a CLI (`arrabon`) and MCP server (`arrabon-mcp`)
so a person or an AI agent can post one. Stellar **testnet only**, with free test XLM or USDC that has no value.

| Path | What | Language |
|---|---|---|
| `contracts/bond/` | the contract and its 51 tests (`src/lib.rs`, `src/test.rs`) | Rust, soroban-sdk 30.1.0 |
| `client/` | library, `arrabon` (`src/node/cli-commands.ts`, one function per command), `arrabon-mcp` | TypeScript, Node 22.12+ |
| `web/` | the web page; bundles `client/src/browser.ts` | TypeScript, no framework |
| `action/` | GitHub Action; `dist/index.js` is the committed bundle the runner executes | TypeScript |
| `docs/SPEC.md` | the interface all parts share (function table, errors, bond id, config file) | |
| `docs/THREAT_MODEL.md` | what is enforced, what is not | |
| `deployments.json`, `evidence/` | contract id, transaction hashes, archived transactions, a real agent session, GitHub records | |
| `study/` | look back at 750 public pull requests; `node study/analyse.mjs` prints every number offline (`collect.mjs` and `elsewhere.mjs` need `gh`) | Node 22+ |
| `scripts/verify-evidence.mjs` | checks each recorded transaction's function, payments and success, and the live Wasm hash | Node 18+ |

## Commands (run from the repo root unless noted)

```sh
# contract: needs rustup; rust-toolchain.toml pins 1.96.0 and installs it on first use
cargo test                                   # 51 tests
cargo clippy --all-targets -- -D warnings
cargo fmt --all -- --check
python3 scripts/break-the-contract.py        # about 3 minutes: breaks the contract 34 ways, the tests must catch each
stellar contract build                       # optional; needs stellar-cli 30.x. Wasm 16.1 KB

# client
cd client && npm ci && npm run typecheck && npm test && npm run build     # 94 tests

# action
cd action && npm ci && npm run lint && npm test && npm run check-dist     # 208 tests; dist must match source

# web page (needs client/ installed first)
cd web && npm ci && npm run typecheck && npm test && npm run build        # 12 tests

# linter for client, action, web and scripts (rules in biome.json; also runs in CI)
npx --yes @biomejs/biome@2.6.12 lint --error-on-warnings

# on-chain evidence
node scripts/verify-evidence.mjs             # needs network; --offline checks the archived copies only
```

## Rules for changing this repo

0. **The old name stays in five places:** the contract's type and crate names, the bond id prefix `submission-bond/v1`, the hidden
   comment lines `<!-- submission-bond:... -->`, the sandbox repository's name, and `evidence/`. Everything else says Arrabon.

1. **Nothing is mocked in shipped code.** Test doubles live under `client/test/` and `action/test/doubles/` and are not
   shipped. If you add a stub, label it under "Nothing is mocked" in the README.
2. **The interface lives in `docs/SPEC.md`.** If you change a function signature, error code or the bond id, change the
   contract, tests, client, action and SPEC in the same commit. The bond id test vector in SPEC must keep passing in
   Rust (`bond_id`) and in TypeScript.
3. **The Action must stay read-only.** `npm run lint` in `action/` fails if shipped code mentions keys or signing. Keep it.
4. **Rebuild the bundle.** After changing `action/src`, run `npm run build` in `action/` and commit `dist/index.js`.
5. **Never write a secret key into the repo.** Keys come from `arrabon setup`, `--key-file`, `BOND_KEY_FILE` or `BOND_SECRET_KEY`. `*.key` is git-ignored.
6. **Do not invent on-chain evidence.** Anything in README or `deployments.json` must be a real transaction that
   `scripts/verify-evidence.mjs` can find. Superseded deployments are listed as superseded, not removed.
7. Keep the contract's rent behaviour: the contract extends bond and repo entries only, never the contract instance
   (that would make every caller pay for it). See `docs/THREAT_MODEL.md`, item 7.

## Environment facts that cost time

- soroban-sdk 30 needs rustc 1.91 or newer; the toolchain file pins 1.96.0.
- Public Soroban RPC keeps transactions and events for about 7 days. Horizon keeps more, and `evidence/tx/` holds copies.
- Testnet Friendbot funds an address once (10,000 XLM). Storage prices on testnet
  change with load: uploading the Wasm cost about 4,000 XLM early on 22 December 2026 and about 5 XLM that evening.
- The contract id is written in one place in the client, `client/src/constants.ts`. After a redeploy change it there, in
  `examples/sandbox-config.json`, `deployments.json` and the README.
- stellar-cli prints a harmless `dotenv_parent_resolution` warning.
