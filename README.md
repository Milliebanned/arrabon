# Arrabon

**A refundable deposit for pull requests and issues from people, or AI agents, a project does not know yet.**
The contract can only ever pay a deposit back to whoever put it down. Nobody earns from calling work spam.

Maintainers are drowning in unchecked AI-written submissions. Godot's say it is
["draining and demoralizing"](https://www.theregister.com/2026/02/18/godot_maintainers_struggle_with_draining/). curl
[ended its bug bounty](https://daniel.haxx.se/blog/2026/01/26/the-end-of-the-curl-bug-bounty/) after fewer than one report in
twenty turned out to be real. Sending one costs nothing; reading one costs a person's time. With Arrabon, a stranger locks a
small deposit in a Stellar smart contract:

* the maintainer **accepts** the work: the deposit goes back;
* the maintainer **says nothing** in time: the deposit goes back;
* the maintainer **marks it as spam**: it stays locked in the contract for good. Nobody receives it, not even the maintainer.

**[See what it does](https://milliebanned.github.io/arrabon/)** or **[open the app](https://milliebanned.github.io/arrabon/app/)**: play both sides in about a minute with free test money, nothing to install.

Live contract on Stellar testnet: [`CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F`](https://stellar.expert/explorer/testnet/contract/CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F).
**An AI agent has done the whole round,** in a test we ran: it read the rules, explained the risk, paid within the limit its owner
set, and got the deposit back: [the pull request](https://github.com/Milliebanned/submission-bond-sandbox/pull/7), [its full session](evidence/agent-run.md).

## How to run it

You need [Node](https://nodejs.org) 22.12 or newer. No wallet, account or key.

```sh
git clone https://github.com/Milliebanned/arrabon && cd arrabon
node scripts/demo.mjs               # installs, builds and serves the page; press "Launch app", then "Start a practice round"
node scripts/verify-evidence.mjs    # checks every transaction we claim against the live network
```

![A practice round on the web page: 5 XLM is deposited, then locked for good as spam in one round and refunded after silence in the next](docs/img/practice-round.gif)

*Everything here runs on testnet. The money has no value, and nothing has been audited.*

## See it on real GitHub items

We opened all of these ourselves, in a [sandbox repository](https://github.com/Milliebanned/submission-bond-sandbox). There are no outside users yet.

| Item | What happened | On-chain |
|---|---|---|
| [Pull request #7](https://github.com/Milliebanned/submission-bond-sandbox/pull/7) | The bot asked for a deposit about 20 seconds after it was opened. We told a Claude agent to handle it; it checked the rules and paid through our MCP server. We pasted its line and accepted | [paid](https://stellar.expert/explorer/testnet/tx/33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344), [paid back](https://stellar.expert/explorer/testnet/tx/383fed82ecf1492b4de139d5ebef5f826ac671ae5f9e705d765f3594419ee90e) |
| [Issue #8](https://github.com/Milliebanned/submission-bond-sandbox/issues/8) | Nobody paid in time, so the bot closed it. A late deposit reopened it. Then it was marked as spam and closed | [paid](https://stellar.expert/explorer/testnet/tx/a2434a166f5cec2d4976e29165734a7de3c09ca2e7906032070b5361bf6f0008), [locked for good](https://stellar.expert/explorer/testnet/tx/0b232a46cdfac316f1e44b7e5d20dcc7c54d8e0f340458915c56d36d40abad5e) |
| [Issue #9](https://github.com/Milliebanned/submission-bond-sandbox/issues/9) | Tried to reuse the deposit of #8. The bot refused it, and closed the issue when no new deposit came | none |
| [Issues #10](https://github.com/Milliebanned/submission-bond-sandbox/issues/10), [#11](https://github.com/Milliebanned/submission-bond-sandbox/issues/11) | #11 was asked for 10 XLM while #10 waited. A 5 XLM deposit was refused as too low, then counted once #10 was accepted | [all four](deployments.json) |
| [Issue #14](https://github.com/Milliebanned/submission-bond-sandbox/issues/14) | Asked for 20 XLM, because two earlier ones were undecided. Paid in full, accepted | [paid](https://stellar.expert/explorer/testnet/tx/75964499f9e6d025263bcd2d4ae564bca536bd268d37c5ce97db027804c31296), [paid back](https://stellar.expert/explorer/testnet/tx/557ef3dab1e30ef14cef34bdf4c3360bc84531ce00bdc40ba2d78708072c6bcb) |
| [Issue #13](https://github.com/Milliebanned/submission-bond-sandbox/issues/13) | Not asked while its author was on the Vouch list. Asked once we took them off | none |

For #8 and #9 we cut the time to pay from 24 hours to 3 minutes and started the bot's check by hand. Items #1 to #6 used earlier contracts. Every transaction is in [`deployments.json`](deployments.json).

## Who uses what

| You are | You use | What it does |
|---|---|---|
| A contributor | [Web page](web/) or [`arrabon`](client/README.md) | Shows the project's rules and track record, locks the deposit, gives you one line to paste |
| An AI agent | [MCP server](client/README.md#use-it-from-an-ai-agent-mcp) | Three tools, inside spending limits its owner sets outside the agent's reach |
| A maintainer | [GitHub Action](action/README.md) | Comments, labels and closes. It reads the chain and holds no key. You decide on the web page or with `arrabon` |

```mermaid
flowchart LR
  P[Contributor or agent] -- post_bond --> C[(Contract holds the deposit)]
  C -- accept --> P
  C -- "claim_timeout: nobody decided" --> P
  C -- slash --> S[Locked in the contract for good, nobody gets it]
  A[GitHub Action] -. reads .-> C
```

**Who pays, and how much**

* People the project knows pay nothing: its team, anyone with a merged commit, and anyone on its [Vouch](https://github.com/mitchellh/vouch) list.
* Newcomers with three merged pull requests in other established projects pay nothing either.
* Everyone else pays the usual deposit. It doubles for each earlier submission of theirs that still waits, up to 16 times, so
  posting in bulk gets expensive while one careful report does not.

A deposit is tied to one project and one GitHub name: its id is a hash of both plus a random number, and that number is the
`Bond-Nonce:` line in the description. Copying someone else's line does nothing.

## Why not just...

**...use GitHub's own limits?** Do, first. GitHub can [cap how many pull requests someone has open at once](https://github.blog/changelog/2026-06-17-limit-open-pull-requests-for-users-without-write-access/)
and [exempt people by age or history](https://github.blog/changelog/2026-10-28-pull-request-limits-exempt-contributors-by-age-or-history/).
A cap limits how many each account sends. A deposit puts a price on each one, and covers issues today.

**...charge a fee?** curl's founder Daniel Stenberg looked at charging for security reports. He called it
[a worse answer than dropping the bounty](https://daniel.haxx.se/blog/2026/01/26/the-end-of-the-curl-bug-bounty/), though he did
not rule it out for later. His objections are the right test:

| His objection | Our answer |
|---|---|
| Charging internationally is a maintenance burden | The project handles no money. The contract does, and works the same everywhere |
| Chargebacks, returns and complaints add work | A refund is one step for the maintainer. If they never decide, anyone can send it. There are no chargebacks |
| It would limit who can submit, even with legitimate issues | **Still true.** People you trust are exempt, and anyone can pay for a newcomer, but a deposit is a barrier. It suits projects that are already closing their doors |
| It is ["a rather hostile way"](https://daniel.haxx.se/blog/2025/07/14/death-by-a-thousand-slops/) for an open project | Partly true. It is less hostile than closing the door to strangers, and nobody gains by calling them spammers |

**...use another deposit tool?** Deposits for pull requests are not our idea. These came first or exist alongside:

| Project | Who gets a lost deposit | Also different |
|---|---|---|
| [slop.cash](https://github.com/SlopDotCash/slopdotcash) (live on Base, Solana, Robinhood Chain) | The platform for stablecoins; [burned](https://github.com/SlopDotCash/slopdotcash/blob/main/docs/slop-product-requirements.md) for its own token. Never the maintainer | Also refunds after silence |
| [CodeReserve](https://news.ycombinator.com/item?id=46847310) (GitHub app) | The maintainer | Deposit depends on a reputation score |
| [PatchBond](https://github.com/PatchBond/patchbond) (NEAR testnet) | Mostly the project, with a cut for the platform | Has an AI judge and disputes, which we do not |
| [sats-stamp](https://btcpp.dev/nairobi/hackathon/projects/9c1b4612-055f-4a40-8340-416fe4dd95d2) (Bitcoin Lightning) | Its page says "forfeited", not to whom | The bot itself holds the money. No refund after silence is mentioned |
| [A comment on Hacker News](https://news.ycombinator.com/item?id=46942938), February 2026 | Half burned, half returned | An idea, not a product. Also a contract with a refund after silence |
| [Vouch](https://github.com/mitchellh/vouch) | No money | People vouch for people. Our bot reads its list |

**What is different here** is one rule, enforced by code nobody can change: no deposit, in any token, is ever paid to anyone but
its payer. Not to the maintainer, not to a platform, not to us. The price is that lost money helps nobody.

**Why Stellar?** The rule is only worth something if nobody can change it, so it lives in a contract with no admin and no upgrade.
Stellar makes that practical for something this small. Posting cost at most 0.04 XLM in our runs (the `fee_charged` field in
[`evidence/tx`](evidence/tx/)) and confirmed in seconds. A payer's signature covers exactly one call and one transfer, so our
tools can refuse anything more before signing, which matters when the payer is an AI agent. Other chains could host the same rule.

## What is proven and what is not

| Part | Status |
|---|---|
| Contract: all three endings | Run live. 51 tests; [34 deliberate breaks](scripts/break-the-contract.py), all caught by them |
| Web page: practice round, posting, checking | Run live in Chrome |
| Web page: paying or deciding with the Freighter wallet | Built, **not tried with the real extension**. Maintainers decide with the `arrabon` command for now |
| `arrabon` command and MCP server | Run live. 84 tests |
| Action on issues and pull requests | Run live: asks, sees the payment, shows the decision, closes unpaid items and spam, reopens on a late deposit, refuses a reused one. 202 tests |
| Growing deposit, Vouch list | Run live |
| Refusing a deposit that is nearly over or already refunded | Tests only |
| Newcomers with merged work elsewhere pay nothing | The search runs live, but nobody who passes it has used our sandbox. That result: tests only |
| Instant pull request checks | Run live. They need [one extra file and one repository setting](action/README.md#pull-requests), because GitHub blocks them by default |
| Who would be asked? | [We looked back at 750 pull requests](study/README.md) in five well-known projects. Today's rules, adjusted after seeing that data, would have asked on 122 (16%). 23 of those were merged, so some good newcomers would pay |
| Does it reduce spam? | **Not measured.** No project outside our sandbox uses it yet |
| Mainnet, audit, appeals | Not done |

**The main weaknesses.** A maintainer can still mark good work as spam out of spite. They gain nothing, but there is no appeal and the
deposit is gone. The page shows each maintainer's record before you pay, but treat it as a hint: a maintainer can pad it with
deposits to themselves, or start a clean one under a new address. A silent maintainer means spam gets its deposit back too; all it
lost was the use of the money for that time.

## Where to look in the code

| Path | |
|---|---|
| [`contracts/bond/src/lib.rs`](contracts/bond/src/lib.rs) | The contract. The only payout is `refund`, and it only pays the person who paid |
| [`client/src/auth-check.ts`](client/src/auth-check.ts) | Refuses to sign anything beyond the one deposit you saw |
| [`action/src/core/decide.ts`](action/src/core/decide.ts) | What the bot does, as a pure function |
| [`web/src/`](web/src/) | The page. No framework and no server |
| [`docs/SPEC.md`](docs/SPEC.md) | The interface all parts share |

The project was called Submission Bond until 23 December 2026. The live contract, the sandbox, the archived evidence and a few
hidden identifiers keep that name, because changing it would break them. A "bond" in the code is a deposit.

To run every test, see [`AGENTS.md`](AGENTS.md). Built for
[Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) by one person with AI coding
agents, starting 22 December 2026. The first commits were made in one go that morning, after the first version worked locally. [MIT licence](LICENSE).
