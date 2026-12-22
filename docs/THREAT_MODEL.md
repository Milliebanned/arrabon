# Threat model

Who can do what to whom, what the contract prevents, and what it deliberately does not.
Every row in the first table names a test in `contracts/bond/src/test.rs` that fails if the defence is removed.

## Actors

| Actor | Wants |
|---|---|
| Submitter (human or AI agent) | Get an issue or PR read, and get the deposit back |
| Maintainer | Read real submissions, not spam |
| Spammer | Flood a repo at near-zero cost |
| Squatter | Register someone else's `owner/repo` name to block or trap people |
| Hostile token issuer | Get a payer to deposit a worthless, fee-charging or freezable token |
| Griefer | Make a maintainer or submitter lose money or time |

## What the contract enforces

| Risk | Defence | Test |
|---|---|---|
| Maintainer ignores a submission to keep the money | After the deadline `accept`/`slash` are refused; the only exit is a refund to the payer | `maintainer_cannot_slash_after_the_deadline` |
| Funds stuck if nobody acts | Anyone can call `claim_timeout` once the deadline has passed; it refunds the payer | `timeout_refunds_payer_and_anyone_can_trigger_it`, `timeout_is_refused_before_the_deadline` |
| Maintainer slashes twice, or refunds then slashes | Each bond is decided once (`BondNotOpen`) | `a_bond_can_only_be_decided_once`, `slashed_bond_cannot_be_refunded_by_timeout` |
| Stranger slashes or accepts | `accept`/`slash` need the bond's maintainer signature | `stranger_cannot_slash`, `payer_cannot_accept_their_own_bond_early` |
| Someone posts a bond in a victim's name to drain them | `post_bond` needs the payer's signature, including for the token transfer | `nobody_can_post_a_bond_in_someone_elses_name`, `strict_auth_post_bond_needs_the_payers_signature_over_the_token_transfer` |
| Maintainer changes the rules after a bond is posted | Maintainer, token, amount and deadline are copied into the bond | `rule_changes_do_not_touch_open_bonds` |
| Maintainer swaps the token to one the payer did not expect | The payer's signature pins the token; a different token is refused (`TokenMismatch`) | `payer_pins_the_token_so_a_swapped_token_is_refused` |
| Maintainer lengthens the lock-up after the payer looked | The payer's signature pins the longest window they accept (`LockupTooLong`) | `payer_caps_the_lockup_they_accept` |
| Squatter registers a real project's name first | Rules are keyed by (repo, maintainer), so a squatter's entry is a separate entry that nobody is sent to | `squatter_registering_the_same_name_does_not_block_or_alter_the_real_maintainer`, `payer_cannot_be_bonded_to_a_squatters_entry_by_accident` |
| Look-alike names (`Owner/Repo` vs `owner/repo`) | Only canonical lowercase `owner/name` is accepted | `repo_names_must_be_canonical_lowercase_owner_slash_name` |
| Token that charges a fee or does not move funds | The contract compares its balance before and after the transfer and refuses a shortfall (`UnsupportedToken`) | `a_token_that_does_not_really_move_funds_is_refused` |
| Reusing a bond id | Second `post_bond` with the same id fails, even after the first bond is finished | `bond_id_cannot_be_reused`, `bond_id_cannot_be_reused_even_after_the_bond_is_finished` |
| Funds held for no reason | The contract only holds funds for `Open` bonds; every final state moves them out | `many_bonds_do_not_interfere`, `two_repos_with_different_tokens_stay_separate` |
| Someone else edits repo rules | `update_repo` needs the registered maintainer | `only_the_maintainer_can_change_rules`, `registering_a_repo_needs_the_maintainers_own_signature` |
| Failed payment leaves a ghost bond | The whole call reverts | `payer_without_funds_cannot_post_and_leaves_no_record` |
| A bond expires from storage before it can be settled | Each write extends the bond to its deadline plus 2 days; anyone can `bump_bond` | `bond_lifetime_covers_the_decision_window_plus_the_settle_margin`, `bump_really_extends_the_lifetime` |

## What the contract cannot enforce (and what we do about it)

1. **Repo ownership.** A contract cannot know who owns `owner/repo` on GitHub, so anyone can register any name.
   Squatting is harmless by construction (see the table), and the checker ignores an on-chain config unless its
   maintainer address equals the address written in the repo's own `.github/submission-bond.json`, which only people
   with write access can change.
2. **Unfair slashing.** A maintainer can slash a good submission. The contract cannot judge quality. Every slash is a
   public transaction with the payer, amount and maintainer, so a pattern of unfair slashes is visible to anyone.
   There is no appeal in this version.
3. **Bond reuse across submissions.** The bond id includes the author's GitHub login, so it cannot be borrowed. The
   checker also rejects a nonce that already appears in an earlier issue or PR in the same repo. This check is off-chain.
4. **Identity.** The GitHub login inside the bond id is a claim the submitter makes. Claiming someone else's login only
   wastes the claimer's own deposit, because the checker compares it with the real PR author.
5. **Pricing out honest newcomers.** A deposit is a barrier. Trusted people skip it, and the bond is refunded when the
   submission is accepted or ignored, so the cost to an honest submitter is the lock-up, not the amount.
6. **Chain availability.** If the RPC cannot be read, the checker never closes anything.
7. **Storage expiry.** Bond and repo entries are extended by the contract as described above. The contract instance and
   its Wasm code are not extended by the contract: doing that from inside each call measured at thousands of XLM of rent
   on testnet. Anyone can keep them alive with `stellar contract extend`. Expired entries can be restored, but a contract
   whose instance has expired answers nothing until someone restores it.
8. **Frozen or clawed-back tokens.** If a token issuer freezes the contract's balance or claws it back, the refund
   fails. Only plain Stellar asset contracts without those flags are supported; the test token in this repo has neither.
   A hostile issuer is the payer's risk to check, which is why the client prints the token before it signs.
9. **Bond-id front-running.** Someone who sees a bond id in a public pending PR could post a bond with the same id first
   (it costs them a deposit, refundable to them). The submitter's cure is to post the bond before opening the PR.
10. **No maintainer rotation.** A repo's maintainer address cannot be changed; a maintainer who loses their key
    registers again under a new address, and the repo config file points to the new one.
11. **Dust bonds.** The contract enforces the repo's minimum, not a sensible one. Choosing it is the maintainer's job.

## Not in scope

Reputation scoring, appeals, mainnet use, real USDC, and any claim that this reduces spam by a measured amount.
No such measurement was made.
