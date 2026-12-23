# Arrabon: shared interface spec (v1)

One contract, one GitHub Action, one client library with a CLI and an agent (MCP) tool.
Every part must follow this file exactly, because they are built separately.

## 1. Network

| Item | Value |
|---|---|
| Network | Stellar **testnet** |
| Passphrase | `Test SDF Network ; September 2015` |
| Soroban RPC | `https://soroban-testnet.stellar.org` |
| Horizon | `https://horizon-testnet.stellar.org` |
| Amounts | integers in the token's smallest unit, 7 decimals (`10000000` = 1.0000000) |
| Bond token | any plain Stellar Asset Contract, chosen per repo. The tools know two by name: XLM and Circle's test USDC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`). The demo repos use native testnet XLM (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`), which Friendbot gives away free. |

## 2. Contract functions (`contracts/bond/src/lib.rs`)

| Function | Auth | Result |
|---|---|---|
| `register_repo(repo: String, maintainer: Address, token: Address, min_amount: i128, timeout_secs: u64)` | maintainer | stores rules under the key (repo, maintainer) |
| `update_repo(repo, maintainer, min_amount, timeout_secs, active: bool)` | maintainer | changes rules for future bonds (the token cannot change) |
| `post_bond(bond_id: BytesN<32>, repo: String, maintainer: Address, token: Address, payer: Address, amount: i128, max_timeout_secs: u64)` | payer | locks funds; the payer's signature pins repo, maintainer, token and the longest lock-up they accept |
| `accept(bond_id)` | bond's maintainer, before the deadline | refund payer |
| `slash(bond_id)` | bond's maintainer, before the deadline | the deposit stays in the contract for good: no function pays it out, to anyone |
| `claim_timeout(bond_id)` | nobody (anyone may call), at/after the deadline | refund payer |
| `get_repo(repo, maintainer) -> RepoConfig` | none | `{maintainer, token, min_amount, timeout_secs, active}` |
| `get_record(repo, maintainer) -> Record` | none | `{posted, accepted, slashed, timed_out}` as `u32`; all zero if nothing was posted |
| `get_bond(bond_id) -> Bond` | none | `{repo, payer, maintainer, token, amount, created_at, deadline, status}` |
| `bump_bond(bond_id)`, `bump_repo(repo, maintainer)` | none | extends storage lifetime: a bond to its deadline plus 2 days; repo rules to about 30 days (posting a bond does this too) |

`status` is one of `Open`, `Accepted`, `Slashed`, `TimedOut`.
Limits: decision window 60 seconds to 30 days; repo name 3 to 128 characters. The contract has no admin and no upgrade function.

| Code | Error | Meaning |
|---|---|---|
| 1 | RepoAlreadyRegistered | this maintainer already registered this repo |
| 2 | RepoNotFound | no rules under (repo, maintainer) |
| 3 | BondAlreadyExists | the bond id is taken |
| 4 | BondNotFound | no such bond |
| 5 | BondNotOpen | already accepted, slashed or timed out |
| 6 | AmountTooLow | below the repo's minimum |
| 7 | DecisionWindowClosed | too late to accept or slash |
| 8 | DecisionWindowStillOpen | too early to claim the timeout refund |
| 9 | InvalidConfig | bad name, amount or window |
| 10 | RepoInactive | the maintainer paused new bonds |
| 11 | TokenMismatch | the payer named a token other than the repo's |
| 12 | LockupTooLong | the repo's window exceeds the payer's `max_timeout_secs` |
| 13 | UnsupportedToken | `token` is not a token contract, or the contract did not receive exactly `amount` |

Token contracts have their own error numbers, which overlap with these. Decode a code only when it comes from the bond contract.

Events: topic 0 is the name (`repo_registered`, `repo_updated`, `bond_posted`, `bond_accepted`, `bond_slashed`, `bond_timed_out`),
topic 1 is the maintainer, topic 2 is the repo (for `repo_*`) or the bond id (for `bond_*`).

## 3. Bond id (the one thing every part must compute identically)

```
nonce    = 32 lowercase hex chars (16 random bytes), chosen by the submitter, one per submission
bond_id  = SHA-256( utf8("submission-bond/v1|" + lower(repo) + "|" + lower(github_login) + "|" + nonce) )
```

`repo` is `owner/name` and the contract only accepts it in ONE canonical spelling: lowercase ASCII letters, digits and `- _ .`, exactly one `/` (not first or last), 3-128 chars. Clients and the Action must lowercase the repo before every contract call. `bond_id` is 32 bytes, written as 64 lowercase hex chars when shown to humans.
Because the GitHub login is inside the hash, one person's bond cannot be used for another person's submission.

Test vector (all parts must reproduce it):

```
repo   = "acme/widgets"
login  = "Octocat"
nonce  = "00112233445566778899aabbccddeeff"
input  = "submission-bond/v1|acme/widgets|octocat|00112233445566778899aabbccddeeff"
```
expected = `d8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0`

## 4. The marker in an issue or pull request

The submitter adds one line anywhere in the issue/PR body:

```
Bond-Nonce: 00112233445566778899aabbccddeeff
```

Regex: `^\s*Bond-Nonce:\s*([0-9a-f]{32})\s*$` (multiline, case-insensitive on the label, hex lowercase after trimming).
The first match wins. The Action derives `bond_id` from the nonce and the **author's GitHub login**.

## 5. Repo config file: `.github/arrabon.json`

Only people with write access can change this file, which is what ties a GitHub repo to a Stellar maintainer address.

```json
{
  "version": 1,
  "network": "testnet",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "contract": "C...",
  "repo": "owner/name",
  "maintainer": "G...",
  "token": "C...",
  "trusted": ["login-one", "login-two"],
  "trustedAssociations": ["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR"],
  "graceHours": 24,
  "trustMergedElsewhere": { "pullRequests": 3, "minStars": 100 },
  "repeatMultiplier": 2,
  "vouchFile": ".github/VOUCHED.td",
  "enforceFrom": "2026-12-22T00:00:00Z",
  "helpUrl": "https://..."
}
```

`enforceFrom`, `helpUrl`, `trustMergedElsewhere`, `repeatMultiplier` and `vouchFile` are optional. Clients that sign never take `contract` or `rpcUrl` from this file: they
trust one contract of their own and stop if the file names another. The full list of defaults is in the
[Action's README](../action/README.md#config-githubarrabonjson).

Rules the checker applies, in order:
1. The file's `repo` must equal the real repository (`owner/name`, case-insensitive) and must be written in lowercase. Always call the contract with the lowercase name.
2. `get_repo(repo, maintainer)` on the contract (with the file's `maintainer`) must succeed, and its `token` must equal the file's.
   If there is no such entry, the repo is **not protected**: say so, do nothing else. Another party registering the same name
   cannot interfere, because rules are keyed by (repo, maintainer).
3. Author is exempt (no bond needed) if their login is in `trusted` (case-insensitive), or their GitHub
   `author_association` is in `trustedAssociations`, or the item was opened before `enforceFrom`,
   or the `vouchFile` vouches for them, or their pull requests were merged by people in enough different projects elsewhere (`trustMergedElsewhere`; not for
   someone the `vouchFile` denounces).
4. Otherwise a valid bond is required. The amount is the contract's minimum, times `repeatMultiplier` for each earlier
   submission of the same author that waits for a deposit or a decision (open, or closed in the last week), at most 16 times. The notice records the amount;
   after that it can only go down.

## 6. What "valid bond" means to the checker

Given author login `L`, nonce `n`:
1. `bond_id = sha256(...)` as in section 3.
2. `get_bond(bond_id)` succeeds. If `BondNotFound` -> no bond.
3. `bond.repo` equals the file's repo, `bond.maintainer` equals the file's maintainer.
4. The contract refused anything below the minimum when the bond was posted, and raising the minimum later must not
   invalidate it. The Action checks the amount only when section 5, rule 4 asked for more than the minimum.
5. The same author has not used the bond on another issue or PR in the repo. The first valid use is recorded in a hidden
   line of the bot's comment and stays linked, even if the description is edited.
   When a bond is first seen it must be open with at least half of its decision time left. One that is too old, or was already
   refunded for lack of an answer, does not count. One that was already accepted is not credited either, but the item is not closed for it.
6. Status mapping:

| Bond status | Label | Meaning |
|---|---|---|
| `Open` | `bond:posted` | valid, waiting for the maintainer |
| `Accepted` | `bond:accepted` | maintainer accepted, deposit refunded |
| `Slashed` | `bond:slashed` | maintainer judged it spam: close it |
| `TimedOut` | `bond:expired` | nobody decided in time, refunded |
| none | `bond:required` | comment with instructions |

## 7. How a maintainer's answer on GitHub reaches the contract

`arrabon settle` reads every item labelled `bond:posted` and signs with the maintainer's key:

| On GitHub | Call |
|---|---|
| Pull request merged, or label `accepted` | `accept` |
| Label `spam` | `slash` |
| Both, or a deposit that is settled, late, or for another repo or maintainer | skipped, with the reason |
| Closed only | nothing: authors can close their own items |

The bond id comes only from the hidden header of the bot's own comment, and is checked against the contract before anything is signed.

## 8. Behaviour guarantees

* The Action and the client never hold or ask for a secret key except in the explicit commands that sign
  (`post_bond`, `accept`, `slash`, `settle`, `register`). The Action only **reads** the chain.
* Every command that signs prints the transaction hash and an explorer link.
* Nothing is mocked in the shipped tools. Test doubles live only under `test/`, and are named as such.
