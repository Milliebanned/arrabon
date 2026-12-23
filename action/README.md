# Submission Bond: GitHub Action

Asks people a repository does not know yet for a small refundable deposit ("bond") on a Stellar Soroban contract before
their issue or pull request is reviewed, and shows the state of that deposit with one label and one comment.

It **only reads the chain**. It never holds, asks for or needs a secret key. Stellar testnet only.

## Install

1. Register the repository on the contract with your maintainer key (see [`client/`](../client/)).
2. Commit `.github/submission-bond.json` to the default branch, from [`examples/submission-bond.json`](examples/submission-bond.json).
3. Commit the workflow, from [`examples/submission-bond.yml`](examples/submission-bond.yml). Replace `OWNER` and `REF`.

Set `dry-run: 'true'` first to read the planned actions in the log. `dist/` is committed, so there is no build step.

### Pull requests

New and edited issues are checked at once. Pull requests are checked by any comment on them (a person's, or another
app's), by every push to the default branch, and by the schedule. No special permission is needed.

**Do not count on the schedule alone.** The example asks for every 15 minutes, but GitHub gives no guarantee: in our
sandbox it ran twice in the first 12 hours. It also stops in public repositories after 60 days without activity.

For instant checks, add the `pull_request_target` trigger. Since 2 December 2026 GitHub
[blocks that event in public repositories by default](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target):
runs end in `startup_failure` with no jobs. An admin can allow it under Settings > Actions > Policies. The policy is an
allowlist, so limit it to this workflow file and list `issues`, `issue_comment`, `push`, `schedule`, `workflow_dispatch` and `pull_request_target`.
The plain `pull_request` event is no substitute: for forks its token is read-only.

## What it does

| Situation | Label | Result |
|---|---|---|
| Trusted author, or created before `enforceFrom` | none | nothing |
| No valid bond | `bond:required` | one comment with instructions; closed `graceHours` after that notice |
| Bond open | `bond:posted` | waits for the maintainer; reopened if this Action had closed it for lack of a bond |
| Bond accepted | `bond:accepted` | deposit refunded |
| Bond slashed | `bond:slashed` | closed; the deposit went to the contract's `slash_to` address |
| Bond timed out | `bond:expired` | deposit refunded |

* The submitter adds `Bond-Nonce: <32 hex>` to the description. The bond id is a hash of repo, GitHub login and nonce
  ([SPEC](../docs/SPEC.md)), so a bond works only for the login it was made for.
* **One bond, one submission.** The first valid bond is recorded in a hidden line of the bot's comment and stays linked,
  even if the author edits the description or renames the account. The same author cannot use it on another item. What
  other people write is ignored.
* A bond that was already refunded when first seen is not credited, because it may belong elsewhere. Such an item is
  labelled `bond:required` but never closed for it; a maintainer decides.
* **Closing** happens only for a slashed bond, or once the grace period since the notice is over. The run that gives notice
  never closes. The Action does not close an item twice for the same reason, so a maintainer's reopen stands.
* If the repository is inactive on the contract, nobody can post a bond, so none is asked for and nothing is closed.

### Scheduled and manual runs

They read every open issue and PR and check up to `max-items`: new and unbonded items first, then items waiting for a
decision, including closed or merged ones. If there are more, each run checks a different part. Settled items are
skipped. Without `enforceFrom`, items older than 7 days that were never checked are left alone, so installing does not
notify a whole backlog.

`GITHUB_TOKEN` allows 1,000 API requests per hour per repository. A run needs about one per checked item plus one per
100 open items; on a very large repository lower `max-items` or run less often.

### When something cannot be read

| Problem | What happens |
|---|---|
| RPC down, undecodable answer, archived entry, unexpected contract error | Nothing is changed. Warning in the log and job summary, output `unchecked`. The next run tries again. |
| GitHub cannot list the author's other items | The same, for a new bond. A bond already linked keeps its status. |
| Config missing | Warning; nothing is changed. |
| Config invalid, or for another repository | The job fails and lists the problems. |
| Not registered, or on-chain token or `slash_to` differs from the config | Warning: not protected; nothing is changed. |

## Config: `.github/submission-bond.json`

Read from the default branch, so only people who can push there can change it.

| Field | Required | Meaning |
|---|---|---|
| `version` | yes | `1` |
| `contract` | yes | Submission Bond contract (`C...`) |
| `repo` | yes | `owner/name` in lowercase, at most 128 characters |
| `maintainer` | yes | `G...` address that registered the repo |
| `token` | yes | deposit token (`C...`); must match the chain |
| `slashTo` | no | where slashed deposits go; if set, it must match the chain |
| `enforceFrom` | no, recommended | date such as `2026-12-22`; older submissions never need a bond |
| `graceHours` | no | hours between notice and closing, default `24` |
| `trusted` | no | logins that need no bond, default `dependabot[bot]`, `renovate[bot]`, `github-actions[bot]` |
| `trustedAssociations` | no | default `OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR` (anyone with a merged commit) |
| `helpUrl` | no | address of the Submission Bond web page. The comment links to it with the repo, login and number (or bond id) filled in |
| `rpcUrl`, `network` | no | default `https://soroban-testnet.stellar.org`, `testnet` (the only one supported) |

Setting `trusted` or `trustedAssociations` replaces the default list. Inputs and outputs are described in
[`action.yml`](action.yml). If you pass your own `github-token`, also set `bot-login` to its account.

## Security

* **No submitted code runs.** There is no checkout, and login, association, state, labels and body are only treated as data. That
  is what makes the optional `pull_request_target` safe. Never add a checkout of PR code or `${{ github.event... }}`
  text in a `run:` step to this workflow.
* Text from a submission is never repeated in the comment. State is read only from the first lines of a comment written by
  `bot-login`. Another workflow running as `github-actions[bot]` that posts user text verbatim could imitate it.
* `rpcUrl` is trusted: a lying server could invent bonds.
* `npm run lint` fails if `src/` mentions keys, signing, sending transactions or running processes. It is a text check.

## Known limits

* **New commits after a check are not noticed.** An author can push more after a bond is posted or accepted. Review the
  final diff before merging.
* **Changing `maintainer` in the config** makes bonds held by the old address invalid here. They get a new notice and
  grace period. Settle open bonds first.
* A private organisation member may appear to GitHub as a stranger. Add them to `trusted`.
* A submitter whose bond expired and who adds a new one to a **pull request** is noticed only by a
  `pull_request_target` run; the schedule skips settled items.
* A closed pull request is checked for a newly added bond for 7 days after its last update.
* Bonds are added by editing the description; comments are not read.

## Develop

```sh
npm ci
npm run lint        # types + the text check above
npm test
npm run check-dist  # rebuild; fails if dist/ differs from git
```

`src/core/` is pure policy (no network, no clock), `src/io/` talks to GitHub and the chain, `test/doubles/` holds the fakes.
`test/run.test.ts` runs the whole Action with the real Octokit against a fake GitHub API.

## Verified live

On 2026-12-22 **v0.1.0** ran on issues in [a public sandbox](https://github.com/Milliebanned/submission-bond-sandbox):
required, posted, accepted, and slashed with the issue closed (copies in [`evidence/github/`](../evidence/github/)). Its pull request runs
failed because of the GitHub block described above. The current chain reader was also run against that deployed
contract: rules, an accepted bond, and both "not found" errors.

**Not verified live:** this version of the Action on GitHub, including the scheduled pull request check, auto-close,
reopening and the reuse check; and a contract that has `slash_to`. These are covered by tests only.
