# Submission Bond

**A refundable deposit that open-source maintainers can require from strangers who open issues and pull requests, held by a Soroban contract on Stellar. A person or an AI agent posts it, the maintainer refunds it or keeps it, and if the maintainer says nothing the deposit goes back by itself.**

Stellar **testnet only**. The deposit is a test token called BOND that this project issued; it has no value and is not USDC.
Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). All code in this repository was written between 2026-12-22 and the submission date; `git log` shows it.

## Proof it runs (on-chain, public, checkable)

| | |
|---|---|
| Network | Stellar testnet |
| Bond contract | [`CCLE24GV4Z5INZZJKHCB5LDXOQBDU7SW5PX33QQU65UERHKJD23OIOOE`](https://stellar.expert/explorer/testnet/contract/CCLE24GV4Z5INZZJKHCB5LDXOQBDU7SW5PX33QQU65UERHKJD23OIOOE) |
| Test token (BOND, a Stellar asset contract) | [`CAWV2WTAVUXHHDIZOVSDHRZWGKVYHBMTKIJRTZKUKVA5FBARVKXYPJPK`](https://stellar.expert/explorer/testnet/contract/CAWV2WTAVUXHHDIZOVSDHRZWGKVYHBMTKIJRTZKUKVA5FBARVKXYPJPK) |
| Wasm hash | `5ff36b64c1f8e6c2e2ae834d7af01a666bdb84a150cf1954de16390892211b79` (13,823 bytes) |
| Live GitHub demo | [submission-bond-sandbox](https://github.com/Milliebanned/submission-bond-sandbox): [issue 1](https://github.com/Milliebanned/submission-bond-sandbox/issues/1) (bond accepted), [issue 2](https://github.com/Milliebanned/submission-bond-sandbox/issues/2) (bond slashed, issue closed) |

Check all of it with one command (Node 18+, no install, reads the public testnet):

```sh
node scripts/verify-evidence.mjs
```

It looks up every transaction listed below on Horizon, fails if any is missing or unsuccessful, and checks that the slashed deposits are in the maintainer's account.
`--offline` checks only the archived copies in `evidence/tx/`, because the public Soroban RPC forgets transactions after about 7 days (Horizon keeps more).

| What happened | Transaction |
|---|---|
| Deploy the bond contract | [`af8ee6b29380…`](https://stellar.expert/explorer/testnet/tx/af8ee6b293801bb558e3bc0029db8424e0a5138b9df2d01b101c942fff009560) |
| register_repo for the sandbox repo (3 day window) | [`0ff40017011f…`](https://stellar.expert/explorer/testnet/tx/0ff40017011f269334c019cf1136bdef1d8edef1991df4888f97135a4aa6b841) |
| register_repo for the fast demo repo (60 second window) | [`e0f38f029184…`](https://stellar.expert/explorer/testnet/tx/e0f38f0291846d0f72b92dcc07b834e11682196464943996f923dcec331d43c2) |
| post_bond, 10 BOND from payer | [`cef4be602225…`](https://stellar.expert/explorer/testnet/tx/cef4be602225207b445d6d6ea33f5257acd2e165619710f18e13dfb64e1e1e36) |
| accept: maintainer refunds the payer | [`39faf1ebe443…`](https://stellar.expert/explorer/testnet/tx/39faf1ebe443b7f2de79df986ab90e1a9d325ee26fc3f8ad76121cf76e18a053) |
| post_bond, 10 BOND from agent | [`756bdfa955e5…`](https://stellar.expert/explorer/testnet/tx/756bdfa955e5ad267e2a92934a60bd5a923c10b47430ad6b9a05ad7979fa29c6) |
| slash: maintainer takes the deposit | [`2baea8bb49d9…`](https://stellar.expert/explorer/testnet/tx/2baea8bb49d99ff148eb963b360472030637a6092b3188a32a2d9041940cd53f) |
| post_bond, 10 BOND from payer, 60 second window | [`a7ea39ef4ed9…`](https://stellar.expert/explorer/testnet/tx/a7ea39ef4ed9440114c995b98b64507723845f8e6764a10e11d57882ebaf5bbb) |
| claim_timeout by a third party after the deadline: payer refunded | [`af83443be14c…`](https://stellar.expert/explorer/testnet/tx/af83443be14c673600da960f604ec37708a55bba71ed3efe06e8f62738afe4fc) |
| post_bond made by an AI agent through the bond-mcp server (see evidence/mcp-demo.log) | [`ac9ec20345cc…`](https://stellar.expert/explorer/testnet/tx/ac9ec20345cc29c03d1feaf93e7b2686a3cddfdb337068f2bf1f327cc3688ee1) |
| accept: maintainer refunds the agent | [`d693a3bf9e9d…`](https://stellar.expert/explorer/testnet/tx/d693a3bf9e9d32cbbc097703f4d1c245fa28a42a86aed689e71158ae036383de) |
| post_bond for sandbox issue #1 (GitHub login Milliebanned) | [`00550247edf6…`](https://stellar.expert/explorer/testnet/tx/00550247edf673876be4f55a48e0a9ede89acd6f83559101298a050f7fd959d0) |
| accept for sandbox issue #1: label became bond:accepted | [`ab4d36f295ce…`](https://stellar.expert/explorer/testnet/tx/ab4d36f295cebf0caf59f5c958822fbf4c52b7a3c546a8d47aaac952d632e2ff) |
| post_bond for sandbox issue #2 (junk submission) | [`b6c7da4e0efc…`](https://stellar.expert/explorer/testnet/tx/b6c7da4e0efc6ced092ea563143b07e67bfb2c4722bcccb437e5b336abc67699) |
| slash for sandbox issue #2: label became bond:slashed and the issue was closed | [`b2b5b82794e8…`](https://stellar.expert/explorer/testnet/tx/b2b5b82794e808d90b0621b539676cd43835f0f7afb42ec535c52b20cb3fa23f) |
| bondctl register: repo milliebanned/submission-bond-registered-by-bondctl (min 5, 2 days) | [`edf19317b643…`](https://stellar.expert/explorer/testnet/tx/edf19317b64336d1b0606e0262939c2ac3db532dea92f45559510e5a3779e2a3) |
| bondctl update-repo: minimum raised to 6 | [`d1401ebef51d…`](https://stellar.expert/explorer/testnet/tx/d1401ebef51d6de6dfc4927dbe97569aba836facd1f65f5f5120f49d587fcae6) |
| bondctl bump --repo | [`df08ff2cdd5a…`](https://stellar.expert/explorer/testnet/tx/df08ff2cdd5ab1c88011e5fb0e8d541a9f654337f162d13fc432f2c3c2f5fee1) |
| bondctl bump --bond (an accepted bond) | [`a0a6522188b4…`](https://stellar.expert/explorer/testnet/tx/a0a6522188b4ffbb7405d2250f5c14ce15c3f878adc2587e41c50dc59fee4833) |

Every row is a real transaction made while building this; nothing is simulated. Two earlier deployments are listed as superseded in [`deployments.json`](deployments.json) (they were never used for a bond).

## The problem

Sending an issue or pull request costs nothing, reading one costs a maintainer's time, and AI tools have made the first number smaller still.

- curl ended its bug bounty at the end of January 2026 after floods of AI-generated reports; its founder cited a surge to eight times the usual rate in one week during 2025 ([The Register, 2026-01-21](https://www.theregister.com/2026/01/21/curl_ends_bug_bounty/)).
- Godot's maintainers described AI-generated pull requests as draining and demoralizing ([The Register, 2026-02-18](https://www.theregister.com/2026/02/18/godot_maintainers_struggle_with_draining/)), and in July 2026 the project moved to ban most AI-written contributions and require approval from newer contributors ([The New Stack](https://thenewstack.io/godot-bans-ai-coding-agents/)).
- GitHub added an option to limit pull requests to collaborators or turn them off ([reported by The Register](https://www.theregister.com/2026/02/18/godot_maintainers_struggle_with_draining/)). Those are blunt: they also shut out honest newcomers.

A refundable deposit sits in between: an honest newcomer gets the money back, a spammer or an unsupervised agent loses it, and a maintainer who ignores the submission cannot keep it. In the sources above the pain is reported; **we did not measure how much spam a deposit removes, and there is no such number in this repo.** A text search of about 2,900 Stellar project READMEs on 2026-12-22 found no project aimed at maintainers receiving AI slop (bounty projects pay contributors, the opposite direction); that search is not reproduced in this repo.

## How it works

1. A maintainer registers their repo's rules on the contract: the token, the minimum deposit, and how long they have to decide.
2. A stranger (or their AI agent) reads the rules and locks a deposit for one issue or pull request. The tool prints a line, `Bond-Nonce: <32 hex>`, to paste into the issue.
3. The GitHub Action reads the chain, finds the bond for that author and repo, and labels the item `bond:posted`. No bond: `bond:required`, and a comment says how to post one; unbonded items are closed after a grace period.
4. The maintainer **accepts** (deposit goes back to the submitter) or **slashes** (deposit goes to the maintainer; the Action closes the item).
5. If the maintainer does nothing, **anyone** can call `claim_timeout` after the deadline and the deposit goes back to the submitter. After the deadline the maintainer can no longer slash, so ignoring a submission never pays.

```
 submitter / AI agent                 Soroban contract                  maintainer
        │  post_bond(id, repo, maintainer, token, amount, max_lockup)       │
        ├────────────────────────────────►│ holds deposit (Open)            │
        │                                 │◄───────── accept(id) ───────────┤  deposit → submitter
        │                                 │◄───────── slash(id)  ───────────┤  deposit → maintainer
        │◄── claim_timeout(id), anyone ───┤  only after the deadline        │  deposit → submitter
                                          ▲
              GitHub Action (read-only) ──┘  get_repo / get_bond → label + one comment
```

### Contract functions ([`contracts/bond/src/lib.rs`](contracts/bond/src/lib.rs), spec in [`docs/SPEC.md`](docs/SPEC.md))

| Function | Who signs | Effect |
|---|---|---|
| `register_repo(repo, maintainer, token, min_amount, timeout_secs)` | maintainer | Sets the rules for `(repo, maintainer)` |
| `update_repo(repo, maintainer, min_amount, timeout_secs, active)` | maintainer | Changes rules for **new** bonds only; open bonds keep theirs |
| `post_bond(bond_id, repo, maintainer, token, payer, amount, max_timeout_secs)` | payer | Locks the deposit. The payer's signature pins the token and the longest lock-up they accept |
| `accept(bond_id)` / `slash(bond_id)` | maintainer | Refund / take the deposit; only before the deadline, only once |
| `claim_timeout(bond_id)` | anyone | After the deadline, refund the payer |
| `get_repo`, `get_bond`, `bump_bond`, `bump_repo` | none | Read; extend storage lifetime |

Protections and what they cost: 42 Rust tests, including strict-authorisation tests that check who must sign. [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) lists each attack, the test that covers it, and what the contract cannot prevent.
The bond id is `sha256("submission-bond/v1|" + lower(repo) + "|" + lower(github_login) + "|" + nonce)`, so a bond only works for the GitHub login it was made for.

## What is in the box

| Part | Path | What it does |
|---|---|---|
| Contract | [`contracts/bond/`](contracts/bond/) | The deposit logic above |
| Client, CLI, MCP server | [`client/`](client/) | `bondctl` for people; `bond-mcp` for AI agents (tools `get_repo_rule`, `post_bond`, `check_bond`) |
| GitHub Action | [`action/`](action/) | Read-only checker; never holds a key, never checks out PR code |
| Evidence | [`deployments.json`](deployments.json), [`evidence/`](evidence/) | Contract ids, transaction hashes, archived transaction and GitHub JSON |

For an AI agent the point is that it can pay to be read without a human in the loop: `bond-mcp` reads the repo's rule, refuses to spend above a cap the operator set (`BOND_MAX_AMOUNT`), pins the maintainer and token from the operator's environment so a prompt cannot redirect it, and returns the line to put in the issue. `evidence/mcp-demo.log` is a real run of an MCP client against the live contract.

## What works today, and what does not

| Item | Status |
|---|---|
| Contract: register, post, accept, slash, timeout, update, bump | Works. 42 tests; all of it also run on testnet (table above) |
| `bondctl` all commands | Works on testnet |
| `bond-mcp` (3 tools) | Works on testnet; spending cap refusal shown in `evidence/mcp-demo.log` |
| GitHub Action on **issues** | Works. Run live in the sandbox: required → posted → accepted, and posted → slashed → closed |
| GitHub Action on **pull requests** | Written and unit-tested only. Live PR runs in the sandbox ended in `startup_failure`, even for a probe workflow that only ran `echo`; cause not found |
| Action: hourly schedule, exempt authors, nonce reuse search, auto-close after grace | Unit-tested only; not run live |
| Mainnet, real USDC | Not built, not claimed |
| Reputation, appeals, measuring spam reduction | Not built |
| Token support | Plain Stellar asset contracts only. Fee-charging tokens are refused; freezable or clawback tokens are the payer's risk (see threat model) |

Cost of testing on testnet: fees there are very high at the moment (uploading this Wasm cost about 4,000 XLM), which is why the contract extends only bond and repo entries, not the contract instance. See [`AGENTS.md`](AGENTS.md).

## Run it yourself

Needs: Rust via rustup (the repo pins 1.96.0), Node 22+, and `stellar-cli` 30.x for `stellar contract build`.

```sh
git clone https://github.com/Milliebanned/submission-bond && cd submission-bond

cargo test                                           # expect: 42 passed
(cd client && npm ci && npm test && npm run build)   # expect: 53 pass
(cd action && npm ci && npm test)                    # expect: 123 pass
node scripts/verify-evidence.mjs                     # expect: all checks passed
```

Read a repo's rules from the live contract (no key needed):

```sh
cd client
node dist/cli.js status milliebanned/submission-bond-sandbox --config ../examples/sandbox-config.json
```

Post a bond yourself (needs a funded testnet account that holds BOND; the key is read from a file, never from an argument):

```sh
node dist/cli.js post --config ../examples/sandbox-config.json --login <your-github-login> --key-file ./my.key
```

Run the MCP server for an agent host (stdio):

```json
{ "mcpServers": { "submission-bond": {
  "command": "node", "args": ["/path/to/submission-bond/client/dist/mcp.js"],
  "env": { "BOND_SECRET_KEY": "S...", "BOND_CONTRACT": "CCLE24GV…OIOOE",
           "BOND_MAINTAINER": "G…", "BOND_TOKEN": "C…", "BOND_MAX_AMOUNT": "15" } } } }
```

Use the Action in a repo (full file in [`action/examples/`](action/examples/)):

```yaml
- uses: Milliebanned/submission-bond/action@v0.1.0
```

with `.github/submission-bond.json` on the default branch (see [`examples/sandbox-config.json`](examples/sandbox-config.json)).

## For judges: where each criterion is addressed

| Criterion | Where to look |
|---|---|
| Working product | The command block above; `node scripts/verify-evidence.mjs`; the two sandbox issues; CI badge on the repo |
| Innovation | A refundable deposit that returns on its own if ignored, built so an AI agent can pay it; no Stellar project found aimed at maintainers receiving AI slop (see the problem section for how weak that check is) |
| Market fit | The problem section; maintainers are the user. We have no adoption numbers |
| Code quality | `docs/THREAT_MODEL.md` with a test per defence; the commit history; the pure decision core in `action/src/core/`; CI runs all three test suites |

## Layout

```
contracts/bond/   Soroban contract and tests
client/           library, bondctl, bond-mcp
action/           GitHub Action (dist/index.js is the committed bundle)
docs/             SPEC.md, THREAT_MODEL.md
deployments.json  contract ids and every transaction hash
evidence/         archived transaction JSON, GitHub issue JSON, MCP run log
scripts/          verify-evidence.mjs
examples/         sandbox repo config
```

## Roadmap

Mainnet with a real stablecoin; a sponsor-paid bond so a trusted party can vouch for a newcomer; maintainer key rotation; a published measurement of how many submissions a deposit deters (not done).

## Licence

MIT, see [`LICENSE`](LICENSE).
