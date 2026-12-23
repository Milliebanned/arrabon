# Arrabon

[![The Arrabon website: spam protection for Stellar's open source projects](docs/img/landing.png)](https://milliebanned.github.io/arrabon/)

**Arrabon protects Stellar's open source projects from spam pull requests. A newcomer, human or AI agent, locks a small deposit in a Stellar smart contract before their work is reviewed. Accepted work gets it back. Spam doesn't.**

## Who it is for

**Maintainers of open source projects on Stellar.** They add Arrabon to their repository, set the deposit and decide what is accepted. The people and AI agents who send them work pay the deposit when the bot asks for it.

Stellar's own teams have described the problem:

* **JavaScript library:** outside pull requests have gone up, and they are ["taking up a significant amount of reviewer time that could be spent on higher priority issues"](https://github.com/stellar/js-stellar-sdk/pull/1728).
* **Wallet:** ["Reviewer time is the scarcest resource this project has"](https://github.com/stellar/freighter/blob/HEAD/CONTRIBUTING.md).
  AI makes it easy to produce large amounts of code, and "Human review capacity does not scale with it."
* **All Stellar repositories:** unsolicited pull requests ["will be closed without an explanation and reported as spam"](https://github.com/stellar/.github/blob/HEAD/CONTRIBUTING.md).
* **Stellar Wave**, which pays people to fix issues in Stellar projects, had [over 3,000 pull requests merged](https://www.drips.network/blog/posts/wave-2-changelog) in its first
  ten days. Its organisers then added limits "to curb spam".

Arrabon gives a project another choice: let newcomers in, with a deposit. It runs on GitHub, where Stellar's code lives, so
any other GitHub project can use it too.

## How to run

**Live link, nothing to install:** [milliebanned.github.io/arrabon/app](https://milliebanned.github.io/arrabon/app/)

**On your computer:**

1. Install [Node.js](https://nodejs.org) 22.12 or newer and [Git](https://git-scm.com/downloads). You don't need a wallet, account or key.
2. Download the code:

   ```sh
   git clone https://github.com/Milliebanned/arrabon
   cd arrabon
   ```

3. Start the demo with this one command. It installs, builds and serves everything:

   ```sh
   node scripts/demo.mjs
   ```

4. Open the address it prints, normally `http://localhost:4173`. Press **Launch app**, then **Lock a test deposit**.

**To check our Stellar transactions** against the live network, run `node scripts/verify-evidence.mjs`.

**Environment variables:** none are needed. `PORT` changes the page's address from `localhost:4173`. The AI agent server has [its own settings](client/README.md#use-it-from-an-ai-agent-mcp), and `arrabon agent` fills them in for you.

**Nothing is mocked.** The page, the command, the agent server and the bot all use the live contract on Stellar testnet, with free test money. Stand-ins exist only inside the automated tests.

## What happens to the deposit

There are three ways it can end, and the maintainer's decision is final:

| The maintainer | The deposit |
|---|---|
| Accepts the work | Goes back to whoever paid it |
| Says nothing before the time runs out | Goes back to whoever paid it |
| Marks it as spam | Stays locked in the contract for good. Nobody receives it |

* **Website:** [milliebanned.github.io/arrabon](https://milliebanned.github.io/arrabon/)
* **Docs:** [milliebanned.github.io/arrabon/docs](https://milliebanned.github.io/arrabon/docs/). Step by step for contributors, AI agents and projects
* **App:** [milliebanned.github.io/arrabon/app](https://milliebanned.github.io/arrabon/app/). Play both sides in about a minute, with free test money and no wallet
* **Contract on Stellar testnet:** [`CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F`](https://stellar.expert/explorer/testnet/contract/CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F)

![A test deposit in the app: 5 XLM is locked for good as spam in one round, and paid back in the next](docs/img/practice-round.gif)

## Use it in your project or with your agent

[Install the `arrabon` command](https://milliebanned.github.io/arrabon/docs/#install), then:

```sh
arrabon init --repo owner/name      # run in your project's folder: saves your rules on Stellar and writes the GitHub files
arrabon agent --max-amount 10       # gives your AI agent its own test account and limit, and prints how to connect it
```

The docs have the remaining steps for [projects](https://milliebanned.github.io/arrabon/docs/#project) and [AI agents](https://milliebanned.github.io/arrabon/docs/#agent).

## How it works

1. A maintainer adds Arrabon to their repository and sets the deposit.
2. Someone the project does not know opens a pull request or issue.
3. A GitHub bot comments with the deposit it needs and a link to pay it.
4. They pay, and paste the one line they get back into the description.
5. The bot sees the deposit on Stellar and labels the submission `bond:posted`, so the maintainer knows to look.
6. The maintainer accepts it or marks it as spam. If they do neither in time, anyone can send the refund.

```mermaid
flowchart LR
  P[Contributor or AI agent] -- pays --> C[(Stellar contract holds the deposit)]
  C -- accepted --> P
  C -- no answer in time --> P
  C -- spam --> S[Locked for good, nobody gets it]
  A[GitHub bot] -. reads .-> C
```

If nobody pays in time, the bot closes the submission. It reopens by itself when a deposit arrives.

A deposit belongs to one project and one GitHub name, and covers one submission. Copying someone else's line does nothing.

## Who uses what

| You are | You use | What it does |
|---|---|---|
| A maintainer | [GitHub Action](action/README.md) | Comments, labels and closes. It holds no key and cannot move money. You decide with the `arrabon` command |
| A contributor | [The app](https://milliebanned.github.io/arrabon/app/) or the [`arrabon` command](client/README.md) | Shows the project's rules and past decisions, locks the deposit, gives you the line to paste |
| An AI agent | [MCP server](client/README.md#use-it-from-an-ai-agent-mcp) | Reads the rules, pays and checks deposits, inside a spending limit its owner sets |

## Who pays, and how much

* The project's team, anyone with merged work there, and anyone on its [Vouch](https://github.com/mitchellh/vouch) list pay nothing.
* Newcomers with three merged pull requests in other established projects pay nothing.
* Everyone else pays the amount the project sets, in XLM or [USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses). It doubles for each earlier submission of theirs that is still undecided, up to
  16 times, so sending in bulk gets expensive.

We ran these rules over [750 pull requests from five well-known projects](study/README.md). They would have asked for a deposit on 122.

## What Stellar does here

The deposit is held by a Soroban smart contract. It has no owner and cannot be upgraded, so nobody can change the rule that a
deposit is only ever paid back to the person who paid it. Not the maintainer, not a platform, not us.

* **It is cheap.** Posting a deposit cost at most 0.04 XLM in our runs ([receipts](evidence/tx/)).
* **It is fast.** A payment is confirmed in seconds.
* **It is safe for agents.** A signature covers one call and one transfer. Our tools check both and refuse to sign anything more.
* **It takes XLM or USDC.** USDC tracks the dollar, so a project can set a deposit whose value stays steady.
* **It is public.** Anyone can look up a deposit and every decision a maintainer has made.

## Live examples

These are in our own [sandbox repository](https://github.com/Milliebanned/submission-bond-sandbox), on Stellar testnet.

| Item | What happened | On Stellar |
|---|---|---|
| [Pull request #7](https://github.com/Milliebanned/submission-bond-sandbox/pull/7) | An AI agent read the rules, explained the risk and paid within its limit ([full session](evidence/agent-run.md)). Accepted | [paid](https://stellar.expert/explorer/testnet/tx/33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344), [paid back](https://stellar.expert/explorer/testnet/tx/383fed82ecf1492b4de139d5ebef5f826ac671ae5f9e705d765f3594419ee90e) |
| [Issue #8](https://github.com/Milliebanned/submission-bond-sandbox/issues/8) | Closed because nobody paid, reopened by a late deposit, then marked as spam | [paid](https://stellar.expert/explorer/testnet/tx/a2434a166f5cec2d4976e29165734a7de3c09ca2e7906032070b5361bf6f0008), [locked for good](https://stellar.expert/explorer/testnet/tx/0b232a46cdfac316f1e44b7e5d20dcc7c54d8e0f340458915c56d36d40abad5e) |
| [Issue #9](https://github.com/Milliebanned/submission-bond-sandbox/issues/9) | Tried to reuse the deposit from #8. Refused and closed | |
| [Issue #14](https://github.com/Milliebanned/submission-bond-sandbox/issues/14) | Asked for 20 XLM instead of 5, because two earlier ones were undecided. Paid and accepted | [paid](https://stellar.expert/explorer/testnet/tx/75964499f9e6d025263bcd2d4ae564bca536bd268d37c5ce97db027804c31296), [paid back](https://stellar.expert/explorer/testnet/tx/557ef3dab1e30ef14cef34bdf4c3360bc84531ce00bdc40ba2d78708072c6bcb) |

A USDC deposit, for a test project that is not on GitHub: 5 USDC [paid](https://stellar.expert/explorer/testnet/tx/a449b866e64681721263964cd4ed3bf6f8129a6fcf89ab5e789a9a1492b531ab) and [paid back](https://stellar.expert/explorer/testnet/tx/d8abe05ccf9b81496c43c04e46343445bb24b2b9715ca763a2b1b347ce147439).

For #8 and #9 the time to pay was set to 3 minutes instead of 24 hours. All transactions are in [`deployments.json`](deployments.json).

## How it compares

| | Who gets a lost deposit |
|---|---|
| **Arrabon** | **Nobody. The contract cannot pay it out** |
| [slop.cash](https://github.com/SlopDotCash/slopdotcash) | The platform for stablecoins. Its own token is burned |
| [CodeReserve](https://news.ycombinator.com/item?id=46847310) | The maintainer |
| [PatchBond](https://github.com/PatchBond/patchbond) | Mostly the project, with a cut for the platform |

GitHub's own [pull request limits](https://github.blog/changelog/2026-06-17-limit-open-pull-requests-for-users-without-write-access/)
cap how many one account can have open. Arrabon puts a price on each one, and works on issues too. You can use both.

## Tests

51 contract tests, 89 for the command and MCP server, 203 for the GitHub Action, 12 for the website.
[`break-the-contract.py`](scripts/break-the-contract.py) breaks the contract in 34 ways, one at a time. The tests catch all 34.
[`AGENTS.md`](AGENTS.md) has the commands.

## Where to look in the code

| Path | What is in it |
|---|---|
| [`contracts/bond/src/lib.rs`](contracts/bond/src/lib.rs) | The Stellar contract |
| [`client/src/auth-check.ts`](client/src/auth-check.ts) | The check before anything is signed |
| [`action/src/core/decide.ts`](action/src/core/decide.ts) | What the bot decides, and why |
| [`web/src/`](web/src/) | The website and app |
| [`docs/SPEC.md`](docs/SPEC.md) | How the parts fit together |
| [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) | Who could attack what, and what the contract prevents |

Built with AI coding agents for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). Arrabon was called Submission Bond until 23 December 2026, so some code and the sandbox keep that name.

[MIT licence](LICENSE)
