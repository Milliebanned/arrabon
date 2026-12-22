# Submission Bond: GitHub Action

Checks that issues and pull requests from unknown authors come with a refundable deposit
("bond") on a Stellar Soroban contract, and reflects the bond's on-chain state on the GitHub item
with a label and one comment.

The Action **only reads the chain** (Soroban RPC `simulateTransaction` on `get_repo` and `get_bond`).
It never holds, asks for or needs a secret key. `npm run lint` fails the build if shipped code mentions
`Keypair`, secret keys, signing or `sendTransaction`.

Status: built and unit-tested against the interface in `docs/SPEC.md`, and run live on the issue path against the
deployed testnet contract in a public sandbox repository (see [What is NOT verified or not built](#what-is-not-verified-or-not-built)
for what was not run live, notably the pull request path).
On testnet the bond token is a test token with no monetary value.

## What it does

For each issue / pull request it handles:

1. Reads `.github/submission-bond.json` from the repository's **default branch** through the API.
2. Checks the config's `repo` is this repo (and written in lowercase), then calls
   `get_repo(repo, maintainer)` with the **lowercase** repo name and the config's `maintainer`. Rules are keyed by
   (repo, maintainer), so another party registering the same name cannot interfere. If there is no such entry, or its
   `token` differs from the config's `token`, the repo is reported as **not protected** and nothing else is done.
3. Authors are exempt if their login is in `trusted` (case-insensitive, bots included), or their
   `author_association` is in `trustedAssociations`. Exempt authors get no label and no new comment; stale `bond:*`
   labels are removed.
4. Everyone else needs a line `Bond-Nonce: <32 hex>` in the description. The bond id is
   `sha256("submission-bond/v1|" + lower(repo) + "|" + lower(login) + "|" + nonce)`, so a bond only works for the
   login it was made for.
5. `get_bond(bond_id)` must exist, belong to this repo and maintainer, hold at least `min_amount`, and its nonce
   must not appear on an earlier issue/PR of the repo.
6. Sets exactly one `bond:*` label (removing other `bond:*` labels) and creates or updates **one** comment
   (found by a hidden `<!-- submission-bond:v1 -->` marker on a Bot-authored comment).

| Chain state | Label | Result |
|---|---|---|
| no valid bond | `bond:required` | comment with step-by-step instructions; closed after `graceHours` |
| `Open` | `bond:posted` | waiting for the maintainer |
| `Accepted` | `bond:accepted` | deposit refunded |
| `Slashed` | `bond:slashed` | **closed** |
| `TimedOut` | `bond:expired` | deposit refunded |

Not-valid reasons shown in the comment: missing marker, malformed marker, bond not found, wrong repo, wrong
maintainer, amount below minimum, nonce already used.

Closing happens in two cases only: a `Slashed` bond, and an unbonded submission older than `graceHours`
(scheduled or later events). Closing uses `not_planned` for issues. **Reopening is never automatic**, and the Action
does not close an item a second time after a maintainer reopens it (the closure is recorded in the hidden comment
marker).

### Fail-safe behaviour

| Situation | What happens |
|---|---|
| RPC unreachable, times out, or returns something undecodable | Warning in the log, **no label, comment or close**. Retried 3 times (500 ms, 1 s backoff, 20 s per try). Next run tries again. |
| Archived ledger entry (needs restore) | Treated as an RPC error, not as "no bond". |
| Any contract error other than RepoNotFound (#2) on `get_repo` or BondNotFound (#4) on `get_bond`, including the writer-side codes 11 TokenMismatch, 12 LockupTooLong, 13 UnsupportedToken and unknown codes | Treated as an RPC error: no label, comment or close. |
| Config file missing | Warning, nothing changed. |
| Config invalid (bad JSON, bad address, mixed-case `repo`, missing `token`, `repo` is another repo, ...) | Job fails with the list of problems, nothing changed. |
| No `get_repo(repo, maintainer)` entry, or its token differs from the config's | Warning, nothing changed. `comment-when-unprotected: true` also posts one explanatory comment. |
| Reuse search (GitHub search API) fails | Logged; the bond is accepted without the reuse check. It never causes a close. |

## Install

1. Register the repo on the contract with your maintainer key (`bondctl register`, from the `client/` package; outside this Action).
2. Commit `.github/submission-bond.json` (template: [`examples/submission-bond.json`](examples/submission-bond.json)).
3. Commit the workflow (template: [`examples/submission-bond.yml`](examples/submission-bond.yml)):

```yaml
name: Submission Bond
on:
  issues:
    types: [opened, edited, reopened]
  pull_request_target:
    types: [opened, edited, reopened]
  schedule:
    - cron: '17 * * * *'
  workflow_dispatch:
permissions:
  contents: read
  issues: write
  pull-requests: write
concurrency:
  group: submission-bond-${{ github.event.issue.number || github.event.pull_request.number || 'sweep' }}
  cancel-in-progress: false
jobs:
  bond:
    runs-on: ubuntu-latest
    steps:
      - uses: OWNER/submission-bond/action@REF
```

Replace `OWNER/.../action@REF` with where this Action lives. `dist/` is committed, so no build step is needed.
Start with `dry-run: 'true'` to read the planned actions in the log.

### Scheduled runs

`schedule` and `workflow_dispatch` re-check up to `max-items` (default 100) **open** issues/PRs that already carry a
`bond:*` label, oldest first. That is how `bond:posted` becomes `bond:accepted`/`bond:slashed` after a maintainer
decides, and how unbonded items get closed once `graceHours` pass. Items that never received a label are only
checked on their own events.

## Config file

| Field | Required | Meaning |
|---|---|---|
| `version` | yes | must be `1` |
| `network` | no | only `"testnet"` is supported (default) |
| `rpcUrl` | no | default `https://soroban-testnet.stellar.org`; must be https (http only for localhost) |
| `contract` | yes | Submission Bond contract address (`C...`) |
| `repo` | yes | `owner/name`, **lowercase** (mixed case is rejected with a clear error); must equal the real repository case-insensitively. Always sent lowercase to the contract. |
| `maintainer` | yes | `G...` address that registered the repo; used as the second argument of `get_repo` |
| `token` | yes | `C...` bond token contract; must equal the token stored on-chain for (repo, maintainer) |
| `trusted` | no | logins (and bots, e.g. `dependabot[bot]` or `dependabot`) that never need a bond |
| `trustedAssociations` | no | default `["OWNER","MEMBER","COLLABORATOR"]` |
| `graceHours` | no | number > 0, default `24` |

Only people who can push to the default branch can change this file; that is what ties the GitHub repo to a Stellar
address.

## Inputs and outputs

| Input | Default | |
|---|---|---|
| `github-token` | `${{ github.token }}` | Needs `issues: write`, `pull-requests: write`, `contents: read`. Use the default token: the comment is found by requiring a Bot author, so a personal access token (a `User`) would create a duplicate comment on each run. |
| `config-path` | `.github/submission-bond.json` | read from the default branch |
| `grace-hours` | (config) | overrides `graceHours` |
| `dry-run` | `false` | log only |
| `comment-when-unprotected` | `false` | see above |
| `max-items` | `100` | scheduled runs only |

Outputs: `status` (of the first item: `unconfigured`, `config_invalid`, `unprotected`, `rpc_error`, `exempt`,
`required`, `posted`, `accepted`, `slashed`, `expired`, `none`), `bond-id`, `processed`, `closed`.

## Security notes

* **Why `pull_request_target` is safe here.** That event runs in the base repository with a write token even for
  fork PRs, which is dangerous only when the workflow checks out or executes the PR's code. This Action does neither:
  there is no `actions/checkout`, nothing from the PR is executed, installed or built, and the only PR data it uses
  is the event's author login, `author_association`, state, labels and body text, treated as data (regex-parsed, never
  passed to a shell or evaluated). The config is read from the **default branch** through the API, never from the PR's
  branch, so a PR cannot change the rules that apply to it. Do not add a checkout of the PR head, or interpolate
  `${{ github.event.pull_request.body }}` / `title` into `run:` scripts in the same job.
* Shipped code has no process execution (`child_process`), no secret handling and no transaction submission; `npm run lint`
  enforces this with a text check.
* The Action's comment slot cannot be hijacked by pasting the hidden marker: only comments by Bot accounts are matched.
* `rpcUrl` comes from the default-branch config, so only people with write access choose which server is queried.
  A malicious RPC could lie about bonds; use a server you trust.
* Bonds are bound to a GitHub login by the hash, and the check uses the login on the item, not text in the body.
  GitHub logins can be renamed or re-registered after an account is deleted; the bond follows the login string.
* Nonce reuse is detected through GitHub search, which can lag a few minutes for brand-new items, and is
  rate-limited (about 30 requests a minute). Two submissions created within the lag window with the same nonce can
  both pass at first; every later re-check repeats the search, so the later (higher-numbered) one flips to
  `bond:required` once the earlier one is indexed. If the search fails the check is skipped, never turned into a close.
* The comment tells submitters to use a testnet test token. Nothing here handles real funds.

## Decisions where the spec was open

* Hex in `Bond-Nonce:` is accepted in either case and lowercased before hashing.
* The minimum-amount check (`bond.amount >= min_amount`) applies while a bond is `Open`. A bond that is already
  `Accepted`, `Slashed` or `TimedOut` is not invalidated if the maintainer later raises `min_amount`.
* Exempt authors get no `bond:*` label (the spec has no label for them).
* On `reopened`, labels and the comment are refreshed but the item is not closed again.
* The instructions use the project CLI: `bondctl post --repo <repo> --login <login>` (syntax from `client/README.md`),
  which prints the `Bond-Nonce:` line to paste into the description. The comment also says to post the bond before, or
  right after, opening the item, and that the nonce goes in the body.
* Only the repo's `token` is compared with the config; `bond.token` is not checked separately (the contract pins it at posting).

## Develop

```sh
npm install
npm run lint        # tsc --noEmit + guard against secrets/mocks in src/
npm test            # node:test via tsx
npm run build       # bundles src/main.ts to dist/index.js (esbuild, CJS, node20)
npm run check-dist  # rebuild and fail if dist/ differs from git
```

Layout: `src/core/` is pure (no network, no clock; `decide(input) -> actions`), `src/io/` has the Soroban RPC reader
and the GitHub adapter, `test/doubles/` holds the in-memory test doubles (never imported by `src/`).

## What is verified

* 123 unit tests (see `npm test`): every row of SPEC sections 5 and 6, the bond id test vector (SHA-256 computed in
  the test and also pinned), marker edge cases, login case-insensitivity, nonce reuse, token mismatch / foreign registrations, lowercase repo calls, RPC failure at
  both calls, idempotent re-runs, grace expiry, reopen handling, forged-marker comments, dry-run.
* Decoding of `Bond` / `RepoConfig` return values using real Stellar SDK `ScVal` encoders built from the contract's
  struct definition in `contracts/bond/src/lib.rs`.
* The Soroban RPC transport against the live testnet: a read-only simulation of a call to a contract that has no
  `get_repo(repo, maintainer)` returns an error, which the reader maps to an error result (fail-safe), and an unreachable server is
  also an error result.
* The bundled `dist/index.js` loads and exits cleanly on an unhandled event.

## What is NOT verified or not built

Verified live (2026-12-22, sandbox repo `Milliebanned/submission-bond-sandbox`, testnet contract in `deployments.json`):
* Issue with no bond: read the rule from the contract, labelled `bond:required`, posted the instruction comment.
* Bond added by editing the description: `bond:posted`. After the maintainer accepted and the workflow was run by hand
  (`workflow_dispatch`): `bond:accepted`, comment updated in place.
* Second issue with a bond that was then slashed: `bond:slashed` and the issue was closed.
* Archived copies of both issues, their comments and label events are in `evidence/github/`.

Not verified live:
* **Pull requests.** Creating a pull request in the sandbox started `pull_request_target` runs that ended in
  `startup_failure`, and so did a probe workflow that only ran `echo` (runs 51141159496 and 51141162278 in the sandbox
  repo). The cause was not found, so the pull request path has only been exercised through the in-memory test double.
* The hourly `schedule` trigger (only `workflow_dispatch` was run), exempt authors, the nonce-reuse search, the
  `graceHours` auto-close, and the fail-safe on an unreachable RPC.
* The exact simulation error text for `RepoNotFound` and `BondNotFound` on a real network.

Not built:
* Mainnet (config accepts only `testnet`).
* Automatic reopening, and any signing or transaction submission (by design).
* `issue_comment` triggers: adding a bond means editing the description, not commenting.
* Pagination beyond the first 50 search hits for the reuse check.
* Handling of a repo registered on chain with `active: false`: new bonds are refused by the contract, existing ones
  are still read normally; the comment does not mention it.
