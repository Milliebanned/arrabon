# Arrabon

**A refundable deposit for issues and pull requests from people a project does not know yet. Whoever judges the work can never earn from rejecting it.**

*Arrabon* (ἀρραβών) is Greek for earnest money: something put down to show you mean it.

Opening a pull request costs nothing. Reading one costs a maintainer real time, and AI tools have made the first part
cheaper still. With Arrabon, a stranger or their AI agent locks a small deposit in a Stellar smart contract:

* the maintainer **accepts** the work: the deposit goes back;
* the maintainer **says nothing**: the deposit goes back;
* the maintainer **marks it as spam**: the deposit stays locked in the contract for good. Nobody receives it: not the
  maintainer, not a friend of theirs, not us.

![A practice round on the web page: 5 XLM is deposited, then locked for good as spam in one round and refunded after silence in the next](docs/img/practice-round.gif)

*A real round on Stellar testnet. The money is free test XLM; nothing here has value, and nothing here is audited.*

**[Try it in your browser](https://milliebanned.github.io/arrabon/)**: play both sides on Stellar's test network, nothing to install.

## How to run it

You need [Node](https://nodejs.org) 22.12 or newer. No wallet, account or key.

```sh
git clone https://github.com/Milliebanned/arrabon && cd arrabon
node scripts/demo.mjs
```

Open the address it prints and press **Start a practice round**. The page makes two throwaway accounts, funds them with
free test money, and lets you play both the contributor and the maintainer on the live contract. It takes about 15 seconds to
set up, and every step links to its transaction.

Then check our own evidence against the network (no install needed):

```sh
node scripts/verify-evidence.mjs
```

## See it on real GitHub items

All three were opened by our own account in a [sandbox repository](https://github.com/Milliebanned/submission-bond-sandbox).

| Item | What happened | On-chain |
|---|---|---|
| [Pull request #7](https://github.com/Milliebanned/submission-bond-sandbox/pull/7) | The bot asked for a deposit about 20 seconds after it was opened. A Claude agent read the rules and paid by itself ([full session](evidence/agent-run.md)). Then it was accepted | [paid](https://stellar.expert/explorer/testnet/tx/33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344), [paid back](https://stellar.expert/explorer/testnet/tx/383fed82ecf1492b4de139d5ebef5f826ac671ae5f9e705d765f3594419ee90e) |
| [Issue #8](https://github.com/Milliebanned/submission-bond-sandbox/issues/8) | Nobody paid in time, so the bot closed it. A late deposit reopened it. Then it was marked as spam and closed | [paid](https://stellar.expert/explorer/testnet/tx/a2434a166f5cec2d4976e29165734a7de3c09ca2e7906032070b5361bf6f0008), [locked for good](https://stellar.expert/explorer/testnet/tx/0b232a46cdfac316f1e44b7e5d20dcc7c54d8e0f340458915c56d36d40abad5e) |
| [Issue #9](https://github.com/Milliebanned/submission-bond-sandbox/issues/9) | Tried to reuse the deposit of #8. The bot refused it, and closed the issue when no new deposit came | none |
| [Issues #10](https://github.com/Milliebanned/submission-bond-sandbox/issues/10), [#11](https://github.com/Milliebanned/submission-bond-sandbox/issues/11), [#12](https://github.com/Milliebanned/submission-bond-sandbox/issues/12) | The same person opens several. The second is asked for 10 XLM instead of 5, and falls back to 5 once the first is accepted | see [`evidence/github`](evidence/github/) |

For #8 and #9 we cut the time to pay from 24 hours to 3 minutes and started the bot's check by hand, to show the closing
without a day's wait. Issues and pull requests #1 to #6 used earlier contracts.

Contract: [`CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F`](https://stellar.expert/explorer/testnet/contract/CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F). Everything is listed in [`deployments.json`](deployments.json).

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

**...charge a fee?** curl's founder Daniel Stenberg rejected charging reporters in
[2025](https://daniel.haxx.se/blog/2025/07/14/death-by-a-thousand-slops/) and
[2026](https://daniel.haxx.se/blog/2026/01/26/the-end-of-the-curl-bug-bounty/). His objections are the right test:

| His objection | Our answer |
|---|---|
| Charging internationally is a maintenance burden | The project handles no money. The contract does, and works the same everywhere |
| Chargebacks, returns and complaints add work | A refund is one click for the maintainer. If they never decide, anyone can send it. There are no chargebacks |
| It would limit who can submit, even with legitimate issues | **Still true.** People you trust are exempt, and anyone can pay for a newcomer, but a deposit is a barrier. It suits projects that are already closing their doors |
| It is "a rather hostile way" for an open project | Partly true. It is less hostile than closing pull requests to strangers, and nobody gains by calling them spammers |

**...use GitHub's own limits?** GitHub can now [cap pull requests and exempt people by account age or history](https://github.blog/changelog/2026-10-28-pull-request-limits-exempt-contributors-by-age-or-history/).
Use that first. It turns away newcomers and new agents however good their work is; a deposit gives them a way in.

**...use what exists?** The idea of a deposit is not new, and we know of these:

| Project | How it differs |
|---|---|
| [slop.cash](https://github.com/SlopDotCash/slopdotcash) (live on Base, Solana, Robinhood Chain) | Also refunds after silence. A lost deposit goes to the platform |
| [PatchBond](https://github.com/PatchBond/patchbond) (NEAR testnet) | Has an AI judge and disputes, which we do not. A lost deposit goes mostly to the project, with a cut for the platform |
| [sats-stamp](https://btcpp.dev/nairobi/hackathon/projects/9c1b4612-055f-4a40-8340-416fe4dd95d2) | A hackathon project using Bitcoin Lightning |
| [Vouch](https://github.com/mitchellh/vouch) | People vouch for people. No money, but a newcomer must know someone. The two work together: our bot reads its list, and a deposit is the way in for everyone else |
| [pub402](https://github.com/devodii/pub402) | Another entry in this hackathon in the same area |

What we do differently is remove the reward for crying spam: a lost deposit goes to nobody at all. The price of that is
that the money helps nobody either. We also make each project's decisions public: every deposit is
counted on-chain as accepted, spam or ignored, and shown to you before you pay.

**Why Stellar?** The rule only means something if we cannot change it, so it has to live in a contract nobody controls; ours has
no admin and cannot be upgraded. Stellar makes a deposit this small practical: posting one cost at most 0.04 XLM in fees in our runs, and
confirmed in seconds. Another chain could do this, and others have.

## What is proven and what is not

| Part | Status |
|---|---|
| Contract: all three endings | Run live. 50 tests; [33 deliberate breaks](scripts/break-the-contract.py), all caught by them |
| Web page: practice round, posting, checking | Run live in Chrome |
| Web page: paying or deciding with the Freighter wallet | Built, **not tried with the real extension** |
| `arrabon` and MCP server | Run live. 84 tests |
| Action on issues and pull requests | Run live: asks, sees the payment, shows the decision, closes unpaid items and spam, reopens on a late deposit, refuses a reused one. 196 tests |
| Growing deposit, Vouch list | Run live |
| Newcomers with merged work elsewhere pay nothing | The search runs live; nobody who passes it has used our sandbox yet, so that result is covered by tests only |
| Instant pull request checks | Run live. They need [one extra file and one repository setting](action/README.md#pull-requests), because GitHub blocks them by default |
| Who would be asked? | [We looked back at 750 pull requests](study/README.md) in five well-known projects. The rules would have asked on 16% of them. 23 of those 122 were merged, so some good newcomers would still pay. About half of new authors' pull requests had no merge or close after 14 days, so we suggest giving the maintainer 14 days or more |
| Does it reduce spam? | **Not measured.** No project outside our sandbox uses it yet |
| Mainnet, audit, appeals | Not done |

The main weakness: a maintainer can still mark good work as spam out of spite. They gain nothing, and every such decision is
counted in public and shown before you pay, but there is no appeal and the deposit is gone.
[The threat model](docs/THREAT_MODEL.md) lists the rest.

## Where to look in the code

| Path | |
|---|---|
| [`contracts/bond/src/lib.rs`](contracts/bond/src/lib.rs) | The contract. The only payout is `refund`, and it only pays the person who paid |
| [`client/src/auth-check.ts`](client/src/auth-check.ts) | Refuses to sign anything beyond the one deposit you saw |
| [`action/src/core/decide.ts`](action/src/core/decide.ts) | What the bot does, as a pure function |
| [`web/src/`](web/src/) | The page. No framework and no server |
| [`study/`](study/README.md) | The look back at 750 pull requests: method, data and limits |
| [`docs/SPEC.md`](docs/SPEC.md) | The interface all parts share |

The project was called Submission Bond until 23 December 2026. The live contract, the formula for deposit ids, the hidden lines
in the bot's comments, the sandbox and the archived evidence keep that name, because changing it would break them.

To run every test, see [`AGENTS.md`](AGENTS.md). Built for
[Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) by one person with AI coding
agents, starting 22 December 2026. [MIT licence](LICENSE).
