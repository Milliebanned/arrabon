# Threat model

Who can do what to whom, what the contract prevents, and what it deliberately does not.
Every row in the first table names a test in `contracts/bond/src/test.rs`. To check that the tests really guard these defences, `python3 scripts/break-the-contract.py` breaks the contract on purpose,
one defence at a time (34 ways), and the tests must fail every time.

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
| Maintainer, or anyone they know, profits from calling good work spam | A slashed deposit is never paid out again. There is no recipient to name, no admin and no upgrade | `slash_pays_nobody_and_the_deposit_stays_in_the_contract`, `a_slashed_deposit_can_never_leave_the_contract` |
| Maintainer slashes unfairly and nobody notices (but see item 15) | `get_record` counts every outcome per repo, and every event names the maintainer | `the_public_record_counts_each_decision_once_per_repo_and_maintainer`, `events_say_who_decided_and_what_happened` |
| Maintainer ignores a submission to keep the money | After the deadline `accept`/`slash` are refused; the only exit is a refund to the payer | `maintainer_cannot_slash_after_the_deadline` |
| Funds stuck if nobody acts | Anyone can call `claim_timeout` once the deadline has passed; it refunds the payer | `claim_timeout_works_with_no_signature_at_all`, `timeout_is_refused_before_the_deadline` |
| Maintainer slashes twice, or refunds then slashes | Each bond is decided once (`BondNotOpen`) | `a_bond_can_only_be_decided_once`, `slashed_bond_cannot_be_refunded_by_timeout` |
| Stranger slashes or accepts | `accept`/`slash` need the bond's maintainer signature | `stranger_cannot_slash`, `payer_cannot_accept_their_own_bond_early` |
| Someone posts a bond in a victim's name to drain them | `post_bond` needs the payer's signature, including for the token transfer | `nobody_can_post_a_bond_in_someone_elses_name`, `strict_auth_post_bond_needs_the_payers_signature_over_the_token_transfer` |
| Maintainer changes the rules after a bond is posted | All terms are copied into the bond | `rule_changes_do_not_touch_open_bonds` |
| Maintainer swaps the token to one the payer did not expect | The payer's signature pins the token; a different token is refused (`TokenMismatch`) | `payer_pins_the_token_so_a_swapped_token_is_refused` |
| Maintainer lengthens the lock-up after the payer looked | The payer's signature pins the longest window they accept (`LockupTooLong`) | `payer_caps_the_lockup_they_accept` |
| Squatter registers a real project's name first | Rules are keyed by (repo, maintainer), so a squatter's entry is a separate entry that nobody is sent to | `squatter_registering_the_same_name_does_not_block_or_alter_the_real_maintainer`, `payer_cannot_be_bonded_to_a_squatters_entry_by_accident` |
| Look-alike names (`Owner/Repo` vs `owner/repo`) | Only canonical lowercase `owner/name` is accepted | `repo_names_must_be_canonical_lowercase_owner_slash_name` |
| Token that charges a fee or does not move funds | The contract compares its balance before and after the transfer and refuses a shortfall (`UnsupportedToken`) | `a_token_that_does_not_really_move_funds_is_refused`, `a_token_that_takes_a_fee_is_refused_even_when_the_contract_already_holds_some` |
| Reusing a bond id | Second `post_bond` with the same id fails, even after the first bond is finished | `bond_id_cannot_be_reused`, `bond_id_cannot_be_reused_even_after_the_bond_is_finished` |
| Funds held for no reason | Every open bond has exactly one way out per outcome; only slashed deposits stay | `many_bonds_do_not_interfere`, `two_repos_with_different_tokens_stay_separate` |
| Someone else edits repo rules | `update_repo` needs the registered maintainer | `only_the_maintainer_can_change_rules`, `registering_a_repo_needs_the_maintainers_own_signature` |
| Failed payment leaves a ghost bond | The whole call reverts | `payer_without_funds_cannot_post_and_leaves_no_record` |
| A bond expires from storage before it can be settled | Posting extends the bond to its deadline plus 2 days; anyone can `bump_bond`; an archived entry is restored, not lost | `bond_lifetime_covers_the_decision_window_plus_the_settle_margin`, `bump_really_extends_the_lifetime` |

## What the contract cannot enforce (and what we do about it)

1. **Repo ownership.** A contract cannot know who owns `owner/repo` on GitHub, so anyone can register any name.
   Squatting is harmless by construction (see the table), and the checker ignores an on-chain config unless its
   maintainer address equals the address written in the repo's own `.github/arrabon.json`, which only people
   with write access can change.
2. **Unfair slashing.** The contract cannot judge quality. A maintainer can still mark good work as spam, out of spite or
   by mistake, or threaten to. They gain nothing from it, and it is counted in public, but the contributor loses the deposit.
   There is no appeal in this version. The price of removing every incentive is that the money helps nobody: it could have
   gone to a charity, but then someone would have to be trusted to choose it.
3. **Bond reuse across submissions.** The bond id includes the author's GitHub login, so it cannot be borrowed. The
   Action records which item a bond belongs to and refuses it on the same author's other items. This check is off-chain.
4. **Identity.** The GitHub login inside the bond id is a claim the submitter makes. Claiming someone else's login only
   wastes the claimer's own deposit, because the checker compares it with the real PR author.
5. **Pricing out honest newcomers.** A deposit is a barrier. Trusted people skip it, and anyone may post the bond on a
   newcomer's behalf (the payer and the GitHub login are separate; the refund goes back to the payer). An honest
   submitter still pays network fees, locks the money for the window, and carries the risk of an unfair slash.
6. **Chain availability.** If the chain or GitHub cannot be read, the Action changes nothing, says so in the run, and tries again
   next time.
7. **Storage lifetime.** The contract keeps bond and repo entries alive, but not its own instance and code, because every
   caller would pay for that; the deployer extends those with `stellar contract extend`. Since protocol 23 an archived
   entry is restored automatically by the next transaction that touches it, whose sender pays the fee
   ([Stellar docs](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival)).
   Archival can cost a fee; it cannot lose a deposit. A testnet reset would wipe everything.
8. **Frozen or clawed-back tokens.** If a token issuer freezes the contract's balance or claws it back, the refund
   fails. Native XLM, used by the demo repos, has no issuer and so cannot be frozen. Circle's USDC cannot be clawed back, but Circle can freeze a holder, including this contract.
   A payer who stops holding a token cannot be refunded in it until they set their account up for it again.
   A hostile issuer is the payer's risk to check, which is why the client prints the token before it signs.
9. **Bond-id squatting.** Anyone who sees an id before it is used can occupy it at almost no cost, by bonding it to a
   repo of their own with a worthless token. No money is at risk: the victim's `post_bond` fails with
   `BondAlreadyExists` and the client retries with a fresh nonce. Do not publish the nonce before posting the bond.
10. **No maintainer rotation.** A repo's maintainer address cannot be changed; a maintainer who loses their key
    registers again under a new address, and the repo config file points to the new one.
11. **Tokens sent straight to the contract.** A plain transfer outside `post_bond` belongs to no bond and is stuck.
    There is deliberately no admin function that could move it.
12. **Dust bonds.** The contract enforces the repo's minimum, not a sensible one. Choosing it is the maintainer's job.
13. **New commits after review.** A deposit covers the submission, not its contents. A contributor can push something else
    to the same pull request after it was read. Review the final commits before merging, as always.
14. **Late checks.** GitHub blocks instant pull request checks by default and runs schedules late, so an unpaid pull request
    can sit unlabelled for hours in a quiet repository. Nobody loses money by it.
15. **The public record is a hint, not proof.** It is kept per project and maintainer address. A maintainer can pad it by depositing
    to themselves and accepting, for network fees only, or register again under a new address and start at zero. A slash cannot
    be erased from the old address.
16. **Ways round the deposit, handled by the Action, not the contract:** paying early so the decision time is nearly over when the
    submission appears; pasting a deposit that was already refunded; closing each submission before opening the next to avoid the
    growing amount. Each has a test named `dodge:` in `action/test/run.test.ts`. Several GitHub accounts remain a way round the growing amount.
17. **Buying a free pass.** Some public projects merge any pull request automatically. The exemption for merged work elsewhere therefore
    counts different projects, not pull requests, and ignores merges made by a bot. Someone with a hand in three popular projects can still get it.
18. **Flooding the bot.** Each new item costs GitHub requests, and a repository has 1,000 an hour. A run stops before they are used up,
    reports what it postponed, and continues next time. A flood delays the bot; it cannot make it approve anything.
19. **One maintainer key.** Whoever holds it can settle the project's open deposits: return them, or lock them. It can never take them. A team has to share the key.

## What protects the person who signs

A repo's file, issue text and the RPC server are all untrusted. The client (CLI, MCP server and web page share the code):

* trusts one contract id of its own, and stops if a repo's file names another;
* compares the authorization it is asked to sign, byte for byte, with the one it built itself: this call and one transfer of
  this amount. An extra transfer hidden in a hostile server's answer is refused;
* pins token, amount and longest lock-up in the signature, and caps the network fee;
* saves the nonce before signing, so a retry after a lost connection finds the first deposit instead of paying twice;
* for agents, keeps per-deposit and total limits in the server's environment, where text the agent reads cannot reach them, and passes on
  only GitHub names and known roles from a project's file, never its free text;
* gives up on a server that does not answer within 20 seconds.

The web page keeps its test keys in the browser's local storage. That is acceptable for free test money only.

## Not in scope

Reputation scoring, appeals, mainnet use, real USDC, and any claim that this reduces spam by a measured amount.
No such measurement was made.
