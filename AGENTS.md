# AGENTS.md

Instructions for AI coding agents and for judges who want to build and run this repo by hand.
Everything here was run on the machine that produced this repo; where something was not run, it says so.

## What this repo is

Submission Bond: a Soroban contract that holds a refundable deposit from the author of an issue or pull request,
a GitHub Action that checks for it, and a client library, CLI (`bondctl`) and MCP server (`bond-mcp`) so a person
or an AI agent can post one. Stellar **testnet only**, with a test token that has no value.

| Path | What | Language |
|---|---|---|
| `contracts/bond/` | the contract and its 42 tests (`src/lib.rs`, `src/test.rs`) | Rust, soroban-sdk 30.1.0 |
| `client/` | library, `bondctl`, `bond-mcp` | TypeScript, Node 22+ |
| `action/` | GitHub Action; `dist/index.js` is the committed bundle the runner executes | TypeScript |
| `docs/SPEC.md` | the interface all three parts share (function table, errors, bond id, config file) | |
| `docs/THREAT_MODEL.md` | what is enforced, what is not | |
| `deployments.json`, `evidence/` | contract id, test token, transaction hashes, archived transaction JSON | |
| `scripts/verify-evidence.mjs` | checks the recorded transactions against the live testnet | Node 18+ |

## Commands (run from the repo root unless noted)

```sh
# contract: needs rustup; rust-toolchain.toml pins 1.96.0 and installs it on first use
cargo test                                   # 42 tests
cargo clippy --all-targets -- -D warnings
cargo fmt --all -- --check
stellar contract build                       # optional; needs stellar-cli 30.x. Wasm ~13.8 KB

# client
cd client && npm ci && npm run typecheck && npm test && npm run build     # 53 tests

# action
cd action && npm ci && npm run lint && npm test && npm run check-dist     # 123 tests; dist must match source

# on-chain evidence
node scripts/verify-evidence.mjs             # needs network; --offline checks the archived copies only
```

## Rules for changing this repo

1. **Nothing is mocked in shipped code.** Test doubles live under `client/test/` and `action/test/doubles/` and are not
   shipped. If you add a stub, label it in the README's "What works" table.
2. **The interface lives in `docs/SPEC.md`.** If you change a function signature, error code or the bond id, change the
   contract, tests, client, action and SPEC in the same commit. The bond id test vector in SPEC must keep passing in
   Rust (`bond_id`) and in TypeScript.
3. **The Action must stay read-only.** `npm run lint` in `action/` fails if shipped code mentions keys or signing. Keep it.
4. **Rebuild the bundle.** After changing `action/src`, run `npm run build` in `action/` and commit `dist/index.js`.
5. **Never write a secret key into the repo.** Keys come from `BOND_SECRET_KEY` or `--key-file`. `*.key` is git-ignored.
6. **Do not invent on-chain evidence.** Anything in README or `deployments.json` must be a real transaction that
   `scripts/verify-evidence.mjs` can find. Superseded deployments are listed as superseded, not removed.
7. Keep the contract's rent behaviour: the contract extends bond and repo entries only, never the contract instance
   (measured at thousands of XLM per call on testnet). See `docs/THREAT_MODEL.md`, item 7.

## Environment facts that cost time

- soroban-sdk 30 needs rustc 1.91 or newer; the toolchain file pins 1.96.0.
- Public Soroban RPC keeps transactions and events for about 7 days. Horizon keeps more, and `evidence/tx/` holds copies.
- Testnet Friendbot funds an address once (10,000 XLM). Testnet resource fees are very high right now: uploading this
  Wasm cost about 4,000 XLM, so deploy from a fresh Friendbot account.
- stellar-cli prints a harmless `dotenv_parent_resolution` warning.
