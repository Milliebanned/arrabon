# Arrabon: GitHub Action

Asks people a repository does not know yet for a small refundable deposit ("bond") on a Stellar Soroban contract before
their issue or pull request is reviewed, and shows the state of that deposit with one label and one comment.

It **only reads the chain**. It never holds, asks for or needs a secret key. Stellar testnet only.

## Install

The quick way: run `arrabon init --repo owner/name` in your project's folder ([guide](https://milliebanned.github.io/arrabon/docs/#project)). It does the three steps below.

1. Register the repository on the contract with your maintainer key (see [`client/`](../client/)).
2. Commit `.github/arrabon.json` to the default branch, from [`examples/arrabon.json`](examples/arrabon.json).
3. Commit the workflow, from [`examples/arrabon.yml`](examples/arrabon.yml), as it is.

Set `dry-run: 'true'` first to read the planned actions in the log. `dist/` is committed, so there is no build step.

### Pull requests

With the workflow above, a pull request is checked by any comment on it (a person's, or another app's), by every push to
the default branch, and by the schedule. **Do not count on the schedule alone.** The example asks for every 15 minutes,
but in our sandbox GitHub ran it twice in the first 12 hours. It also stops in public repositories after 60 days without activity.

To check pull requests the moment they are opened, edited or reopened, add a second small workflow:

1. **Allow the trigger** (public repositories only; needs a repository admin). GitHub
   [blocks `pull_request_target` there by default](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).
   Open Settings > Actions > Policies and create a policy that:
   * is **Active**;
   * targets only the workflow file `.github/workflows/arrabon-pr.yml` (under target workflows, include by pattern);
   * restricts events to `pull_request_target`;
   * does not restrict actors, because strangers' pull requests are the ones to check.
2. **Add the file.** Commit [`examples/arrabon-pr.yml`](examples/arrabon-pr.yml) to
   `.github/workflows/` on the default branch. Keep `arrabon.yml` as it is.
3. **Try it.** Open a pull request and look at the run in the Actions tab. If the trigger is still blocked, the run fails
   without starting. An organization or enterprise policy can also block it.

Step 1 from the command line, as an admin:

```sh
gh api -X POST repos/OWNER/REPO/actions/policies --input - <<'JSON'
{
  "name": "Arrabon pull request check",
  "enforcement": "active",
  "conditions": { "workflow_path": { "include": [".github/workflows/arrabon-pr.yml"], "exclude": [] } },
  "rules": [{ "type": "restrict_action_events", "parameters": { "allowed_events": ["pull_request_target"] } }]
}
JSON
```

**Why this is safe here.** `pull_request_target` is dangerous when a workflow runs the pull request's code with the
repository's write token. This one never does: the workflow file comes from your default branch, has no checkout and no
shell step, and the Action reads the pull request only through GitHub's API, as data. The token can read files and write
issues and pull requests, nothing else. Pin the version to a commit SHA so that the Action's own code cannot change under you.

**Why a second file.** A policy is an allowlist for every event of the files it covers. With the trigger in its own file, the
exception covers that file and nothing else, and `arrabon.yml` keeps working whether or not the policy exists.
Both files use the same concurrency group per pull request, so a check started by a comment and one started by an edit
never run on it at the same time.

New commits do not start a check, because they do not change the deposit. The plain `pull_request` event is no
substitute: for forks its token is read-only.

## What it does

| Situation | Label | Result |
|---|---|---|
| Trusted author, or created before `enforceFrom` | none | nothing |
| No valid bond | `bond:required` | one comment with instructions; closed `graceHours` after that notice |
| Bond open | `bond:posted` | waits for the maintainer; reopened if this Action had closed it for lack of a bond |
| Bond accepted | `bond:accepted` | deposit refunded |
| Bond slashed | `bond:slashed` | closed; the deposit is locked in the contract for good, and nobody receives it |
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

`GITHUB_TOKEN` allows 1,000 API requests per hour per repository. A new item needs about 8 or 9 requests, later checks fewer.
A run stops when fewer than 100 are left, says which items it postponed, and the next run carries on.

### Answering a submission

Merge it or add the label `accepted` to return the deposit; add the label `spam` to lock it. Then run
[`arrabon settle --repo owner/name`](../client/README.md#run-a-repo) with your maintainer key. This Action cannot do that step, because it holds no key.
Only people with triage or write access can merge or label. Closing does not count as an answer, because authors can close their own.

### When something cannot be read

| Problem | What happens |
|---|---|
| RPC down, undecodable answer, archived entry, unexpected contract error | Nothing is changed. Warning in the log and job summary, output `unchecked`. The next run tries again. |
| GitHub cannot list the author's other items or merged work | The same, for a new submission or bond. A bond already linked keeps its status. |
| Config missing | Warning; nothing is changed. |
| Config invalid, or for another repository | The job fails and lists the problems. |
| Not registered, or on-chain token differs from the config | Nothing is changed. The job fails and says the project is not protected, so it cannot look healthy by mistake. |

## Config: `.github/arrabon.json`

Read from the default branch, so only people who can push there can change it.

| Field | Required | Meaning |
|---|---|---|
| `version` | yes | `1` |
| `contract` | yes | Arrabon contract (`C...`) |
| `repo` | yes | `owner/name` in lowercase, at most 128 characters |
| `maintainer` | yes | `G...` address that registered the repo |
| `token` | yes | deposit token contract (`C...`); must match the chain. Test XLM: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`. Test USDC: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `enforceFrom` | no, recommended | date such as `2026-12-22`; older submissions never need a bond |
| `graceHours` | no | hours between notice and closing, default `24` |
| `trusted` | no | logins that need no bond, default `dependabot[bot]`, `renovate[bot]`, `github-actions[bot]` |
| `trustedAssociations` | no | default `OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR` (anyone with a merged commit) |
| `trustMergedElsewhere` | no | someone whose pull requests were merged in this many different public projects of other people needs no deposit. Merges made by a bot do not count. Default `{"pullRequests": 3, "minStars": 100}`; `false` turns it off |
| `repeatMultiplier` | no | `1` to `4`, default `2`: the deposit doubles for each earlier submission of the same author that still waits, up to 16 times the minimum. `1` turns it off |
| `vouchFile` | no | path of a [Vouch](https://github.com/mitchellh/vouch) list, such as `.github/VOUCHED.td`. Vouched people need no deposit; denounced people always do |
| `helpUrl` | no | address of the Arrabon app, `https://milliebanned.github.io/arrabon/app/`. The comment links to it with the repo, login and number (or bond id) filled in |
| `rpcUrl`, `network` | no | default `https://soroban-testnet.stellar.org`, `testnet` (the only one supported) |

Setting `trusted` or `trustedAssociations` replaces the default list. Inputs and outputs are described in
[`action.yml`](action.yml). If you pass your own `github-token`, also set `bot-login` to its account.

## Security

* **No submitted code runs.** There is no checkout, and login, association, state, labels and body are only treated as data. That
  is what makes the optional `pull_request_target` safe. Never add a checkout of PR code, or a `run:` step that uses
  `${{ github.event... }}` text, to these workflows.
* Text from a submission is never repeated in the comment. State is read only from the first lines of a comment written by
  `bot-login`. Another workflow running as `github-actions[bot]` that posts user text verbatim could imitate it.
* `rpcUrl` is trusted: a lying server could invent bonds.
* `npm run lint` fails if `src/` mentions keys, signing, sending transactions or running processes. It is a text check.

## Known limits

* **New commits after a check are not noticed.** An author can push more after a bond is posted or accepted. Review the
  final diff before merging.
* **Changing `maintainer` in the config** makes bonds held by the old address invalid here. They get a new notice and
  grace period. Settle open bonds first.
* **Several accounts.** The growing deposit counts per GitHub account. Someone with ten accounts pays the usual deposit ten times.
* **A deposit must leave time to decide.** When the bot first sees it, at least half of its decision time must be left, and it
  must not have been paid back already. Otherwise someone could pay early, wait, and submit when it is too late to call it spam.
  Someone who paid on time is caught by this only if the bot could not run for half the window; they post again and get the old deposit back.
* **Slow maintainers make it grow for honest people too.** The amount falls again as earlier submissions are decided, never rises
  after the notice, and stops for good after someone's first merge.
* **Merged work elsewhere can be faked** by someone with a hand in three projects that have enough stars. Projects that merge everything
  automatically do not count, and three merges in one project count once. Raise `minStars` if you see it.
* A private organisation member may appear to GitHub as a stranger. Add them to `trusted`.
* A submitter whose bond expired and who adds a new one to a **pull request** is noticed only with the second workflow
  installed; the other checks skip settled items.
* A closed pull request is checked for a newly added bond for 7 days after its last update.
* Bonds are added by editing the description; comments are not read.
* A scheduled or push run covers many items and can overlap with a run for one of them. Each item is read again right
  before a comment, close or reopen. If two runs still comment at the same moment, the oldest comment stays and the other is deleted.

## Develop

```sh
npm ci
npm run lint
npm test
npm run check-dist
```

`lint` checks the types and runs the text check above. `check-dist` rebuilds and fails if `dist/` differs from git.

`src/core/` is pure policy (no network, no clock), `src/io/` talks to GitHub and the chain, `test/doubles/` holds the fakes.
`test/run.test.ts` runs the whole Action with the real Octokit against a fake GitHub API.

## Verified live

On 2026-12-23, in [a public sandbox](https://github.com/Milliebanned/submission-bond-sandbox) with the current contract (copies in [`evidence/github/`](../evidence/github/)):

- [Pull request #15](https://github.com/Milliebanned/submission-bond-sandbox/pull/15) and [issue #16](https://github.com/Milliebanned/submission-bond-sandbox/issues/16): paid, then one merged and the other labelled `spam`, and both settled by one `arrabon settle`.
- [Pull request #7](https://github.com/Milliebanned/submission-bond-sandbox/pull/7): labelled about 20 seconds after opening by the instant workflow, then paid, then accepted.
- [Issue #8](https://github.com/Milliebanned/submission-bond-sandbox/issues/8): closed because nobody paid in time, reopened by a late deposit, then marked as spam and closed.
- [Issue #9](https://github.com/Milliebanned/submission-bond-sandbox/issues/9): a deposit that belongs to #8 was refused, and the issue was closed when no new one came.
- [Issues #10](https://github.com/Milliebanned/submission-bond-sandbox/issues/10), [#11](https://github.com/Milliebanned/submission-bond-sandbox/issues/11) and [#12](https://github.com/Milliebanned/submission-bond-sandbox/issues/12): the second was asked for 10 XLM while the first
  waited, a 5 XLM deposit on it was refused, and it was covered by those 5 once #10 was accepted. #12 fell from 10 to 5 the same way.
- [Issue #14](https://github.com/Milliebanned/submission-bond-sandbox/issues/14): asked for 20 XLM because two earlier ones were undecided. Paid in full, accepted, paid back.
- [Issue #13](https://github.com/Milliebanned/submission-bond-sandbox/issues/13): opened while its author was on the sandbox's Vouch list, so nothing was asked. We removed the list
  afterwards and closed the issue by hand.

The search for merged work elsewhere is switched off in the sandbox so that everybody is asked. It ran live there before, but nobody who passes it has opened anything there; that outcome is
covered by tests only.

For the two closings, `graceHours` was set to 0.05 (3 minutes) and the check was started by hand. It is back at 24. With the
schedule alone a closing can come hours late: GitHub ran our 15-minute schedule only twice in 12 hours.
