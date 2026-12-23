# Submission Bond

**A refundable deposit for issues and pull requests from people a project does not know yet. Whoever judges the work can never earn from rejecting it.**

Opening a pull request costs nothing. Reading one costs a maintainer real time, and AI tools have made the first part
cheaper still. With Submission Bond, a stranger or their AI agent locks a small deposit in a Stellar smart contract:

* the maintainer **accepts** the work: the deposit goes back;
* the maintainer **says nothing**: the deposit goes back;
* the maintainer **marks it as spam**: the deposit goes to an address chosen in advance, such as a charity. The contract
  refuses the maintainer's own address, and we take no cut.

![A practice round on the web page: 5 XLM is locked, then marked as spam in one round and refunded after silence in the next](docs/img/practice-round.gif)

*A real round on Stellar testnet. The money is free test XLM; nothing here has value, and nothing here is audited.*

## How to run it

You need [Node](https://nodejs.org) 22.12 or newer. No wallet, account or key.

```sh
git clone https://github.com/Milliebanned/submission-bond && cd submission-bond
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
| [Pull request #4](https://github.com/Milliebanned/submission-bond-sandbox/pull/4) | The bot asked for a deposit, it was paid on the web page, then accepted | [paid](https://stellar.expert/explorer/testnet/tx/c19613ca0127f5cd987bae8af41c74004b8ccc714830f0590bf5ac65ced6bb97), [paid back](https://stellar.expert/explorer/testnet/tx/bd366c5261909f2564f8303a5a3aa24cdef65c1bfcbf615653275b63197567b5) |
| [Issue #5](https://github.com/Milliebanned/submission-bond-sandbox/issues/5) | A Claude agent read the rules and paid by itself ([full session](evidence/agent-run.md)), then accepted | [paid](https://stellar.expert/explorer/testnet/tx/43df4195444335a6e6c06ecb7f481387b92fb6c19f3f298fd73312e14e9ef7d4), [paid back](https://stellar.expert/explorer/testnet/tx/1482380987388e5bff2ca7675aa9a88f7933999e72720857944d5cc37be8badc) |
| [Issue #6](https://github.com/Milliebanned/submission-bond-sandbox/issues/6) | Marked as spam: closed by the bot, money sent to the spam address | [paid](https://stellar.expert/explorer/testnet/tx/01bb985dc38413f1662cda266799be88d8f70325b7aaad8cdc59c37b7e947a03), [not paid back](https://stellar.expert/explorer/testnet/tx/641c928d548c9640f81967a39607f0965d05944f7903b148d8148f1b84fdc215) |

Contract: [`CDPFOHHTMLJPZ7EFXBB2MYO545N3XDM5EYW76RFXRNYVW4RHUVW5U6MO`](https://stellar.expert/explorer/testnet/contract/CDPFOHHTMLJPZ7EFXBB2MYO545N3XDM5EYW76RFXRNYVW4RHUVW5U6MO). Everything is listed in [`deployments.json`](deployments.json).

## Who uses what

| You are | You use | What it does |
|---|---|---|
| A contributor | [Web page](web/) or [`bondctl`](client/README.md) | Shows the project's rules and track record, locks the deposit, gives you one line to paste |
| An AI agent | [MCP server](client/README.md#use-it-from-an-ai-agent-mcp) | Three tools, inside spending limits its owner sets outside the agent's reach |
| A maintainer | [GitHub Action](action/README.md) | Comments, labels and closes. It reads the chain and holds no key. You decide on the web page or with `bondctl` |

```mermaid
flowchart LR
  P[Contributor or agent] -- post_bond --> C[(Contract holds the deposit)]
  C -- accept --> P
  C -- "claim_timeout: nobody decided" --> P
  C -- slash --> S[Spam address, never the maintainer]
  A[GitHub Action] -. reads .-> C
```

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
| [Vouch](https://github.com/mitchellh/vouch) | People vouch for people. No money, but a newcomer must know someone |
| [pub402](https://github.com/devodii/pub402) | Another entry in this hackathon in the same area |

What we do differently is remove the reward for crying spam, and make each project's decisions public: every deposit is
counted on-chain as accepted, spam or ignored, and shown to you before you pay.

**Why Stellar?** The rule only means something if we cannot change it, so it has to live in a contract nobody controls; ours has
no admin and cannot be upgraded. Stellar makes a deposit this small practical: posting one cost at most 0.02 XLM in fees in our runs, and
confirmed in seconds. Another chain could do this, and others have.

## What is proven and what is not

| Part | Status |
|---|---|
| Contract: all three endings | Run live. 52 tests, each defence [tried by breaking it on purpose](docs/THREAT_MODEL.md) |
| Web page: practice round, posting, checking | Run live in Chrome |
| Web page: paying or deciding with the Freighter wallet | Built, **not tried with the real extension** |
| `bondctl` and MCP server | Run live. 82 tests |
| Action on issues and pull requests | Run live: asks, sees the payment, shows the decision, closes spam. 171 tests |
| Action closing items that never pay, and reopening them | Tests only |
| Pull request checks | Happen on a comment, a push or a schedule. GitHub [blocks instant ones by default](action/README.md#pull-requests) |
| Does it reduce spam? | **Not measured.** No project outside our sandbox uses it yet |
| Mainnet, audit, appeals | Not done |

The main weakness: a dishonest maintainer can name a friend's address as the spam address. The contract cannot know. It does
make the address visible before you pay, fixes it for deposits already made, and counts every such decision in public.
[The threat model](docs/THREAT_MODEL.md) lists the rest.

## Where to look in the code

| Path | |
|---|---|
| [`contracts/bond/src/lib.rs`](contracts/bond/src/lib.rs) | The contract. Every payout goes through one function, `settle` |
| [`client/src/auth-check.ts`](client/src/auth-check.ts) | Refuses to sign anything beyond the one deposit you saw |
| [`action/src/core/decide.ts`](action/src/core/decide.ts) | What the bot does, as a pure function |
| [`web/src/`](web/src/) | The page. No framework and no server |
| [`docs/SPEC.md`](docs/SPEC.md) | The interface all parts share |

To run every test, see [`AGENTS.md`](AGENTS.md). Built for
[Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) by one person with AI coding
agents, starting 22 December 2026. [MIT licence](LICENSE).
