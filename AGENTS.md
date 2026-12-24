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

To check that it works without a browser, add `--check`: it loads every page, checks our transactions on Stellar, prints `OK` and exits 0.

It installs, builds and serves the website. Open the address it prints (normally `http://localhost:4173`), press "Launch app", "Try it", then
"Lock a test deposit". Set `PORT` to use another port, and `HOST=0.0.0.0` inside a container. Live version: https://arrabon.milliebanned.xyz/app/

## Use Arrabon as an agent

**Pay a deposit** (read a project's rules, pay, check it): see [client/README.md](client/README.md#use-it-from-an-ai-agent-mcp).

**Protect the owner's project.** Needs Node 22.12 or newer, Git, and an owner who is an admin of the GitHub repository. GitHub's `gh`
command helps with steps 5 and 6. No wallet.

1. Ask the owner for the deposit (any amount above 0), the currency (`XLM` or `USDC`, which can't be changed later) and the days to decide (1 to 30).
2. Clone this repo outside the owner's project and keep it there, because the command runs from it. If it is already there, use it.
   Installing can take several minutes on a slow connection. Let it finish. If `npm ci` stops with a network error, run it again: it keeps
   what it has downloaded.

   ```sh
   git clone https://github.com/Milliebanned/arrabon ~/arrabon
   cd ~/arrabon/client && npm ci && npm run build
   ```

3. From the main folder of the owner's project, run this with their GitHub name (`git remote get-url origin` shows it) and their answers.
   This example is 12.5 USDC and 7 days:

   ```sh
   node ~/arrabon/client/dist/cli.js init --repo owner/name --min-amount 12.5 --token USDC --timeout 7d
   ```

   It makes the owner's test key, saves the rules on Stellar and writes `.github/arrabon.json`, `.github/workflows/arrabon.yml` and
   `.github/workflows/arrabon-pr.yml`. It never overwrites a file, and it is safe to run again if it stopped halfway. If it says the
   project is already set up, stop and tell the owner. Never print or commit what is inside the key file.
4. Read the rules back from Stellar and show them to the owner with the three files:

   ```sh
   node ~/arrabon/client/dist/cli.js status owner/name --config .github/arrabon.json
   ```

   If the project's default branch is not `main` or `master`, put its name under `branches` in `arrabon.yml`. To let the owner see what the
   bot would do before it comments in public, set `dry-run` to `'true'` in both workflow files. After a yes, push to the default branch:

   ```sh
   git add .github && git commit -m "Add Arrabon" && git push
   ```

   If GitHub refuses with "without `workflow` scope", its login may not add workflow files yet. Ask the owner to run
   `gh auth refresh -h github.com -s workflow` and approve it in the browser, then push again. Pushing over SSH works too.

5. **Allow the pull request check.** GitHub blocks it in public repositories until an admin allows it. Ask the owner again, then run this
   with GitHub's `gh` signed in as an admin. Run it once: if `gh api repos/owner/name/actions/policies` already lists it, skip this step.

   ```sh
   gh api -X POST repos/owner/name/actions/policies --input - <<'JSON'
   {
     "name": "Arrabon pull request check",
     "enforcement": "active",
     "conditions": { "workflow_path": { "include": [".github/workflows/arrabon-pr.yml"], "exclude": [] } },
     "rules": [{ "type": "restrict_action_events", "parameters": { "allowed_events": ["pull_request_target"] } }]
   }
   JSON
   ```

   It worked if the answer has an `id` and `"enforcement": "active"`. Without `gh`, or if it answers 403 or 404 (not an admin), the owner
   can [do it on GitHub](https://arrabon.milliebanned.xyz/docs/#allow).
6. **Check that the bot runs.** The push starts it, and it takes about half a minute. Wait until this shows `completed success`:

   ```sh
   gh run list -R owner/name -w arrabon.yml
   ```

   Then open that run's log. If it has a warning, the bot could not read the rules or reach Stellar, so fix that first. The pull request check
   runs for the first time when somebody opens a pull request. Create the two labels the owner will use:

   ```sh
   gh label create accepted -R owner/name
   gh label create spam -R owner/name
   ```

   Without `gh`, use the project's **Actions** and **Labels** pages. Then tell the owner where the key file is and to keep a copy: only that
   key can accept work or mark spam, and nobody can replace it.
7. **Settle later.** The owner merges a pull request, or adds the label `accepted` or `spam`. That alone moves no money: run `settle` before the
   days to decide run out, because after that a deposit can only go back. Show the list first, and settle only after a yes, because spam can't be undone:

   ```sh
   node ~/arrabon/client/dist/cli.js settle --repo owner/name --dry-run
   node ~/arrabon/client/dist/cli.js settle --repo owner/name --yes
   ```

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

## Commands

Each block can be pasted as it is, from the repo root.

**Contract, 51 tests.** Needs [rustup](https://rustup.rs). `rust-toolchain.toml` pins 1.96.0 and installs it on first use.

```sh
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --all -- --check
```

**Do the contract tests catch mistakes?** Breaks the contract in 34 ways, one at a time; the tests must catch each. Takes 3 to 5 minutes.

```sh
python3 scripts/break-the-contract.py
```

**The contract as deployed.** Optional, needs stellar-cli 30.x. The file it builds has the same SHA-256 as `wasmHash` in `deployments.json` (checked on macOS).

```sh
stellar contract build
shasum -a 256 target/wasm32v1-none/release/submission_bond.wasm
```

**Client: command line, MCP server and library, 100 tests**

```sh
(cd client && npm ci && npm run typecheck && npm test && npm run build)
```

**Website, 16 tests.** Needs the client installed first, with the block above.

```sh
(cd web && npm ci && npm run typecheck && npm run build && npm test)
```

**GitHub Action, 208 tests.** The last step fails if the committed `dist` does not match the source.

```sh
(cd action && npm ci && npm run lint && npm test && npm run check-dist)
```

**Linter** for client, action, web and scripts. Rules are in `biome.json`.

```sh
npx --yes @biomejs/biome@2.6.12 lint --error-on-warnings
```

**Transactions on Stellar.** Needs nothing installed but Node. Add `--offline` to check only the archived copies.

```sh
node scripts/verify-evidence.mjs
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
