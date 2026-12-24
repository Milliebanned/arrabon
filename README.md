# Arrabon

[![The Arrabon website: spam protection for Stellar's open source projects](docs/img/landing.png)](https://arrabon.milliebanned.xyz/)

**Arrabon protects open source projects on Stellar from spam pull requests. Someone the project doesn't know, human or AI agent, locks a small refundable deposit in a Stellar smart contract before their work is reviewed. Accepted work gets it back. Spam doesn't, and nobody else can take it either.**

It works today on Stellar's test network, with free test money: [2.5 minute video](https://youtu.be/VeSl-OqAc3o) · [website](https://arrabon.milliebanned.xyz/) · [app](https://arrabon.milliebanned.xyz/app/) · [docs](https://arrabon.milliebanned.xyz/docs/) · [for AI agents](#for-ai-agents) · [contract and transactions](#verify-it-on-stellar)

## The problem

Sending a pull request is free, and AI has made writing one almost free. Reading one still costs a maintainer their time. Stellar's own teams say so:

* **JavaScript library:** more outside pull requests, on low priority issues or ones with wide impact, are ["taking up a significant amount of reviewer time that could be spent on higher priority issues"](https://github.com/stellar/js-stellar-sdk/pull/1728).
* **Wallet:** ["Reviewer time is the scarcest resource this project has"](https://github.com/stellar/freighter/blob/HEAD/CONTRIBUTING.md), and human review capacity "does not scale" with AI output.
* **All Stellar repositories:** outside pull requests are taken only on issues marked `help wanted`, or where a project says otherwise. The rest ["will be closed without an explanation and reported as spam"](https://github.com/stellar/.github/blob/HEAD/CONTRIBUTING.md).

It is the same across open source:

* **Linux Foundation survey, October 2026:** maintainers estimate that [25% of incoming pull requests are low quality AI work](https://www.linuxfoundation.org/press/new-lf-research-survey-shows-generative-ai-cuts-open-source-coding-time-in-half-but-25-of-incoming-pull-requests-are-considered-ai-slop), and 31% in large projects.
* **GitHub, February 2026:** it [considered letting projects switch pull requests off](https://www.theregister.com/software/2026/02/03/github-ponders-kill-switch-for-pull-requests-to-stop-ai-slop/4334869), because of low quality work that is often written by AI.
* **Godot, February 2026:** a maintainer of the game engine said low quality AI pull requests are [wearing the team down](https://www.theregister.com/software/2026/02/18/godot-maintainers-struggle-with-demoralizing-ai-slop-prs/4206219).
* **curl, January 2026:** it [ended its bug bounty](https://www.theregister.com/security/2026/01/21/curl-shutters-bug-bounty-program-to-stop-ai-slop/5063039) after a flood of poor reports, many made with AI.

Stellar has the volume too. Stellar Wave pays people to fix issues in Stellar projects, and its first ten days brought [over 3,000 merged pull requests](https://www.drips.network/blog/posts/wave-2-changelog) to more than 200 repositories. For the next round its organisers limited applications "to curb spam".

So a maintainer has two poor choices today: read everything, or shut strangers out and lose the good ones.

## Who it is for

| | Who they are | What they do with Arrabon |
|---|---|---|
| **Main user** | A maintainer of an open source project on Stellar who gets more outside pull requests than they can review | Adds the bot, sets the deposit to any amount in XLM or USDC, decides what is accepted |
| **Contributor** | A person the project doesn't know yet | Pays the deposit in the browser and gets it back when the work is accepted, or when nobody answers in time |
| **AI agent** | A coding agent working for a contributor or a maintainer | For a contributor, it reads the project's rules and pays by itself, inside a limit its owner sets. For a maintainer, it sets up the bot and settles decided deposits, each after a yes |

An agent's owner should still check its work before it is sent, as [Stellar's rules](https://github.com/stellar/.github/blob/HEAD/CONTRIBUTING.md) ask.
Arrabon runs on GitHub, so projects outside Stellar can use it too.

## The solution

1. A stranger opens a pull request or issue. The bot asks for the deposit the project chose. It can be any amount, for example 5 XLM or 20 USDC. The bot links to a page where they can pay it.
2. The contract on Stellar holds the money. The bot labels the work, so the maintainer knows which ones are worth opening first.
3. The maintainer answers the way they already do, by merging or labelling. One command, `arrabon settle`, then settles every deposit at once.

| The maintainer | The deposit |
|---|---|
| Merges or accepts the work | Goes back to whoever paid it |
| Says nothing before the time runs out | Goes back to whoever paid it |
| Marks it as spam | Stays locked in the contract for good. Nobody receives it |

![A test deposit in the app: 5 XLM is locked for good as spam in one round, and paid back in the next](docs/img/practice-round.gif)

## Why they would use it

**A maintainer**

* **Less to sort.** The bot closes unpaid work when its time is up, and paid work carries a label. Every bad pull request puts the sender's deposit at risk, and you choose how much that is. Each one still undecided doubles their next deposit, up to 16 times. At 5 XLM that is 80, at 20 USDC it is 320.
* **Regulars notice nothing.** The team, past contributors and people with a record in other projects never pay.
* **Nobody can accuse them of taking the money.** A maintainer who marks work as spam gains nothing, because the contract has no way to pay a lost deposit to anyone.
* **It costs them nothing to run.** There is no server or subscription. The bot is a GitHub Action and never holds a key or money.

**A contributor**

* They get a way in where the door may otherwise be shut.
* Silence can't cost them the deposit, and they can see how the project settled earlier ones before paying.

**An AI agent and its owner**

* It can pay without a card, a browser or someone pressing a button, because it signs with its own Stellar account.
* The owner sets the most it can lock, so a mistake has a known cost.

**Why not a free tool?** They solve different parts, and they work together:

| Already available | What it does | What Arrabon adds |
|---|---|---|
| GitHub's [pull request limits](https://github.blog/changelog/2026-06-17-limit-open-pull-requests-for-users-without-write-access/) | Cap how many one account can have open | A cost for each one, on issues too |
| Closing pull requests to outsiders | Stops all of them | A way in for good newcomers |
| [Vouch](https://github.com/mitchellh/vouch) lists | Let in people somebody already knows | A way in for people nobody knows. Arrabon reads Vouch lists |
| A deposit through a card company | Holds money, on a platform's terms | No platform holds the money, and an AI agent can pay without a card |

## How to run

**Live, nothing to install:** open [Try it](https://arrabon.milliebanned.xyz/app/try/) and press **Lock a test deposit**. You play both sides in about a minute, without a wallet.

**See the bot work:** [open an issue in our sandbox](https://github.com/Milliebanned/submission-bond-sandbox/issues/new). You need a GitHub account. It answers in under a minute.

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

4. Open the address it prints, normally `http://localhost:4173`. Press **Launch app**, **Try it**, then **Lock a test deposit**.

**To test it without a browser,** run `node scripts/demo.mjs --check`. It loads every page, checks the contract and our transactions on Stellar, prints `OK` and exits with code 0. Our automated checks run it on Linux, macOS and Windows.

**With Docker,** this one command does everything:

```sh
docker run --rm --init -p 4173:4173 -e HOST=0.0.0.0 node:24 sh -c "git clone https://github.com/Milliebanned/arrabon && cd arrabon && node scripts/demo.mjs"
```

The first start downloads everything, so give it a few minutes. Then open `http://localhost:4173`.

**Environment variables:** none are needed. `PORT` and `HOST` change the address the demo uses. The AI agent server has [its own settings](client/README.md#use-it-from-an-ai-agent-mcp), and `arrabon agent` fills them in for you.

**Nothing is mocked.** The page, the command, the agent server and the bot all use the live contract on Stellar testnet. Stand-ins exist only inside the automated tests.

### Use it in your project

**In your browser:** [Protect your project](https://arrabon.milliebanned.xyz/app/project/) saves your rules on Stellar with the Varial wallet, then opens GitHub with the three files filled in.

**With your AI agent:** open your project in Claude Code, or any coding agent that can run commands, and paste this. It asks for your deposit, saves your rules on Stellar, and waits for your yes before it changes anything on GitHub.

```text
Protect this GitHub project from spam pull requests with Arrabon. First ask me three things: the deposit amount, the currency (XLM or USDC, which can't be changed later) and how many days I want to decide (1 to 30). You need Node.js 22.12 or newer and Git. If my home folder has no "arrabon" folder yet, clone https://github.com/Milliebanned/arrabon there, not into this project, and keep it. Follow "Protect the owner's project" in its AGENTS.md. Save my rules on Stellar with my answers, then show me the rules and the files it wrote. Ask me before you push the files to GitHub, and ask me again before you allow the pull request check. At the end, check that the bot runs, tell me where my key file is and that I need to keep a copy, and never show what is inside it.
```

**From the command line:** [install the `arrabon` command](https://arrabon.milliebanned.xyz/docs/#install), then:

```sh
arrabon init --repo owner/name
```

Run it in your project's folder. It saves your rules on Stellar and writes the GitHub files. Later, after you merge or label, this settles every decided deposit:

```sh
arrabon settle --repo owner/name
```

The docs have [every step](https://arrabon.milliebanned.xyz/docs/#project).

## For AI agents

An agent can do two jobs:

* **Protect a project.** Give it [this message](#use-it-in-your-project). It installs Arrabon, saves the rules on Stellar and adds the bot. [See a project an agent set up this way](https://github.com/Milliebanned/arrabon-agent-test).
* **Pay a deposit.** Connect it as shown here, and it can read a project's rules and pay by itself.

To pay, the agent gets its own Stellar test account and a small [MCP](https://modelcontextprotocol.io) server with three tools:

| Tool | What it does |
|---|---|
| `get_repo_rule` | Reads a project's deposit, time limit and past decisions |
| `post_bond` | Locks the deposit and returns the line to put in the pull request |
| `check_bond` | Says whether a deposit is waiting, accepted, returned or lost |

**Connect it.** Paste this into Claude Code, or any coding agent that can run commands:

```text
Set up Arrabon for me. You need Node.js 22.12 or newer and Git. Clone https://github.com/Milliebanned/arrabon into my home folder and keep it there. Run "npm ci" and "npm run build" in its client folder, then "node dist/cli.js agent --max-amount 10". Add the MCP server it prints to your settings, and tell me when to restart you.
```

**Then ask it:** `Does milliebanned/submission-bond-sandbox ask for an Arrabon deposit?`

**Its owner stays in control.** With `--max-amount 10`, the agent can lock at most 10 XLM at a time, 50 XLM in total and three deposits at once. It pays at most 1 XLM in network fees each time. The server enforces these limits, and no tool call can change them. An agent that can also run commands on your computer could go around the server, so keep only a little money in its account.

**It can settle deposits for a maintainer too.** Ask it: `Use the Arrabon command we installed to run "settle" for this project with "--dry-run", and show me the list. Settle only after I say yes.`

[A real session](evidence/agent-run.md) shows an agent reading the rules, explaining the risk and paying for a pull request. [All settings](client/README.md#use-it-from-an-ai-agent-mcp) · [Step by step](https://arrabon.milliebanned.xyz/docs/#agent) · [Agent page in the app](https://arrabon.milliebanned.xyz/app/agent/)

## Verify it on Stellar

| Network | Stellar testnet |
|---|---|
| **Contract ID** | [`CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F`](https://stellar.expert/explorer/testnet/contract/CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F) |
| **Contract code (SHA-256)** | `4513639dce67569d33ff23739c47d4536953998d0e4d0e40a5794affcc2cd437` |

One real transaction for everything a deposit can do:

| What happened | Transaction hash |
|---|---|
| Contract deployed | [`8e000e7648b671d004d439662acb330447a79d55a7f6e17e4d19990c9da20cef`](https://stellar.expert/explorer/testnet/tx/8e000e7648b671d004d439662acb330447a79d55a7f6e17e4d19990c9da20cef) |
| Project registered with its rules | [`8aaeaea9e792280368e574739b9d0973fc9bec1719ce9f416f2d7c64411633d8`](https://stellar.expert/explorer/testnet/tx/8aaeaea9e792280368e574739b9d0973fc9bec1719ce9f416f2d7c64411633d8) |
| AI agent locks 5 XLM by itself | [`33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344`](https://stellar.expert/explorer/testnet/tx/33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344) |
| Accepted: the agent's 5 XLM goes back | [`383fed82ecf1492b4de139d5ebef5f826ac671ae5f9e705d765f3594419ee90e`](https://stellar.expert/explorer/testnet/tx/383fed82ecf1492b4de139d5ebef5f826ac671ae5f9e705d765f3594419ee90e) |
| Person locks 5 XLM with the Varial wallet | [`622c62bdb92fc749f44f541653dca85f6763d64942022fbb583382368548b15e`](https://stellar.expert/explorer/testnet/tx/622c62bdb92fc749f44f541653dca85f6763d64942022fbb583382368548b15e) |
| Accepted: the person's 5 XLM goes back | [`1f33348ac28f60c79752340e9619083348055519e7a605e5f4d5ef62be064f6d`](https://stellar.expert/explorer/testnet/tx/1f33348ac28f60c79752340e9619083348055519e7a605e5f4d5ef62be064f6d) |
| Marked as spam: 80 XLM stays locked for good | [`5a492834f7e663074bfdae39a32ca639c6fcb42e70fa588b78cd2edc4cd2ca88`](https://stellar.expert/explorer/testnet/tx/5a492834f7e663074bfdae39a32ca639c6fcb42e70fa588b78cd2edc4cd2ca88) |
| Nobody answered in time: the deposit goes back | [`3307d74ecd8721f276705ff369bc4d6e18ce5e7fa3f67debcdcf99c944a86cb2`](https://stellar.expert/explorer/testnet/tx/3307d74ecd8721f276705ff369bc4d6e18ce5e7fa3f67debcdcf99c944a86cb2) |
| 5 USDC locked | [`a449b866e64681721263964cd4ed3bf6f8129a6fcf89ab5e789a9a1492b531ab`](https://stellar.expert/explorer/testnet/tx/a449b866e64681721263964cd4ed3bf6f8129a6fcf89ab5e789a9a1492b531ab) |
| Accepted: the 5 USDC goes back | [`d8abe05ccf9b81496c43c04e46343445bb24b2b9715ca763a2b1b347ce147439`](https://stellar.expert/explorer/testnet/tx/d8abe05ccf9b81496c43c04e46343445bb24b2b9715ca763a2b1b347ce147439) |

To check all 40 recorded transactions against the live network, run `node scripts/verify-evidence.mjs`. It needs no install. The full list is in [`deployments.json`](deployments.json).

## How it works

```mermaid
flowchart LR
  P[Contributor or AI agent] -- pays --> C[(Stellar contract holds the deposit)]
  C -- merged or accepted --> P
  C -- no answer in time --> P
  C -- spam --> S[Locked for good, nobody gets it]
  A[GitHub bot] -. reads .-> C
```

* A deposit belongs to one project, one GitHub name and one submission. Copying someone else's line does nothing.
* If nobody pays in time, the bot closes the submission. It reopens by itself when a deposit arrives.
* After the deadline the contract refuses every decision except the refund, and anyone can send it.

| Part | Who uses it | What it does |
|---|---|---|
| [GitHub Action](action/README.md) | Maintainers | Comments, labels and closes. It only reads Stellar |
| [`arrabon` command](client/README.md) | Maintainers, contributors | Sets up a project, pays, settles |
| [Web app](https://arrabon.milliebanned.xyz/app/) | Maintainers, contributors | Sets up a project, shows the rules and past decisions, locks the deposit, accepts or marks spam |
| [MCP server](client/README.md#use-it-from-an-ai-agent-mcp) | AI agents | Reads the rules, pays and checks, inside a spending limit |

**Who pays, and how much**

* The project's team, anyone with merged work there and anyone on its Vouch list pay nothing.
* Newcomers with merged work in three other established projects pay nothing.
* Everyone else pays the amount the project sets, in XLM or [USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses). It doubles for each earlier submission of theirs that is still undecided, up to 16 times the usual amount.

We ran an early version of these rules over [750 past pull requests from five well-known projects](study/README.md) outside Stellar. They would have asked for a deposit on 122, and 23 of those were later merged. The study shows who would be asked. It doesn't measure how many would be put off.

## What Stellar does here

The deposit is held by a Soroban smart contract. It has no owner and cannot be upgraded, so nobody can change the rule that a
deposit is only ever paid back to the person who paid it. Not the maintainer, not a platform, not us.

* **It is cheap.** Locking a deposit cost less than 0.06 XLM every time we did it ([receipts](evidence/tx/)), so even a small deposit isn't eaten by fees.
* **It is fast.** A payment is confirmed in seconds.
* **It is safe for agents.** A signature covers one call and one transfer. Our tools check both and refuse to sign anything more.
* **It takes XLM or USDC.** USDC tracks the dollar, so a project can set a deposit whose value stays steady.
* **It is public.** Anyone can look up a deposit and every decision a maintainer has made.

## Live examples

These are in our [sandbox repository](https://github.com/Milliebanned/submission-bond-sandbox), on Stellar testnet. We opened them, paid the deposits and played the maintainer ourselves. The bot's answers and the transactions are real.

The sandbox asks for 5 XLM. Your project can ask for any amount.

| Item | What happened | On Stellar |
|---|---|---|
| [Pull request #17](https://github.com/Milliebanned/submission-bond-sandbox/pull/17) | A useful change. 5 XLM paid, merged, paid back | [paid](https://stellar.expert/explorer/testnet/tx/d573532b57594380abe01b08428904606e95d5329bd713ae8e80ac9f7d5c8e19), [paid back](https://stellar.expert/explorer/testnet/tx/ae6544a76dc5667b9cb52f614116277c13720d8494f1b47aee018c6fba9490c4) |
| [Issue #18](https://github.com/Milliebanned/submission-bond-sandbox/issues/18) | A junk bug report. 5 XLM paid, labelled `spam`, locked for good. The bot closed it | [paid](https://stellar.expert/explorer/testnet/tx/3b99e06ada32f6517ab7aeadfbecbd12784363c1c589584ce81b0d5f30a4fa93), [locked for good](https://stellar.expert/explorer/testnet/tx/071d76dc4b9e02628a7848e567f49f99fda5ed694b2e69ed524eb1a1a463d580) |
| [Pull request #15](https://github.com/Milliebanned/submission-bond-sandbox/pull/15) | Merged on GitHub, then paid back by `arrabon settle` | [paid](https://stellar.expert/explorer/testnet/tx/01fd72f321d9f8a8e560b499cf8d071491267d0ee45bffca9d13f17aa1f66f6c), [paid back](https://stellar.expert/explorer/testnet/tx/c52df1d772a5f8db6ab727d95e5ffe7c882aa0405f6c641f778bf2dd6879ce35) |
| [Issue #16](https://github.com/Milliebanned/submission-bond-sandbox/issues/16) | Labelled `spam` on GitHub, then locked for good by the same command. The bot closed it | [paid](https://stellar.expert/explorer/testnet/tx/4a4c44f24ccf79afa4bd024cbaede2e8e54d03f9568342fa8f2493a23ec662f1), [locked for good](https://stellar.expert/explorer/testnet/tx/5a492834f7e663074bfdae39a32ca639c6fcb42e70fa588b78cd2edc4cd2ca88) |
| [Pull request #7](https://github.com/Milliebanned/submission-bond-sandbox/pull/7) | An AI agent read the rules, explained the risk and paid within its limit ([full session](evidence/agent-run.md)). The deposit was accepted and returned; the pull request itself is still open | [paid](https://stellar.expert/explorer/testnet/tx/33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344), [paid back](https://stellar.expert/explorer/testnet/tx/383fed82ecf1492b4de139d5ebef5f826ac671ae5f9e705d765f3594419ee90e) |
| [Issue #8](https://github.com/Milliebanned/submission-bond-sandbox/issues/8) | Closed because nobody paid, reopened by a late deposit, then marked as spam | [paid](https://stellar.expert/explorer/testnet/tx/a2434a166f5cec2d4976e29165734a7de3c09ca2e7906032070b5361bf6f0008), [locked for good](https://stellar.expert/explorer/testnet/tx/0b232a46cdfac316f1e44b7e5d20dcc7c54d8e0f340458915c56d36d40abad5e) |
| [Issue #9](https://github.com/Milliebanned/submission-bond-sandbox/issues/9) | Tried to reuse the deposit from #8. Refused and closed | |
| [Issue #14](https://github.com/Milliebanned/submission-bond-sandbox/issues/14) | Asked for 20 XLM instead of 5, because two earlier ones were undecided. Paid and accepted | [paid](https://stellar.expert/explorer/testnet/tx/75964499f9e6d025263bcd2d4ae564bca536bd268d37c5ce97db027804c31296), [paid back](https://stellar.expert/explorer/testnet/tx/557ef3dab1e30ef14cef34bdf4c3360bc84531ce00bdc40ba2d78708072c6bcb) |

**Set up by an AI agent.** Given only [our message](#use-it-in-your-project), an agent added Arrabon to a [separate test project](https://github.com/Milliebanned/arrabon-agent-test) and saved its rules, 12.5 XLM and 7 days, [on Stellar](https://stellar.expert/explorer/testnet/tx/3e56f2aeccb8bbc4d0d8f60082ec24e01ebad95456caa5c333b36fd0d970df83). Then we tested the bot it had installed:

| Item | What happened | On Stellar |
|---|---|---|
| [Issue #2](https://github.com/Milliebanned/arrabon-agent-test/issues/2) | A junk issue. 12.5 XLM paid, labelled `spam`, locked for good | [paid](https://stellar.expert/explorer/testnet/tx/c748a3f65e7cca8418e8aee5a01a9fb9c383191869c45ae6e589083b5039695d), [locked for good](https://stellar.expert/explorer/testnet/tx/f3816caa76db3b8bc40b8fb0914447010e400da85ecb3829ddd4193a56cefd22) |
| [Pull request #3](https://github.com/Milliebanned/arrabon-agent-test/pull/3) | Asked for 25 XLM, because the issue was still undecided. Paid, merged, paid back | [paid](https://stellar.expert/explorer/testnet/tx/c3eca087f9fe51bdaa0595490e3b3ca1bbabb319a1fe380a0609558417de301b), [paid back](https://stellar.expert/explorer/testnet/tx/8a52301e9206fce2d695084816e279247b521b4a71cefaa40f5d84a8f5f9ef01) |

A USDC deposit, for a test project that is not on GitHub: 5 USDC [paid](https://stellar.expert/explorer/testnet/tx/a449b866e64681721263964cd4ed3bf6f8129a6fcf89ab5e789a9a1492b531ab) and [paid back](https://stellar.expert/explorer/testnet/tx/d8abe05ccf9b81496c43c04e46343445bb24b2b9715ca763a2b1b347ce147439).

#15 and #16 cost 40 and 80 XLM because three earlier demos were still undecided. For #17 and #18 we switched that doubling off, so they show the usual amount. For #8 and #9 the time to pay was set to 3 minutes instead of 24 hours. All transactions are in [`deployments.json`](deployments.json).

## How it compares

Refundable deposits for pull requests exist on other networks. We looked for one on Stellar and found none. The main difference is where a lost deposit goes:

| | Who gets a lost deposit |
|---|---|
| **Arrabon** (Stellar) | **Nobody. The contract cannot pay it out** |
| [slop.cash](https://github.com/SlopDotCash/slopdotcash) | [The platform, for stablecoins](https://github.com/SlopDotCash/slopdotcash/blob/9015a8062182ef6e709b2e1488366676dc5f4f5d/spec/fees/buyback.md?plain=1#L36). [Its own token is burned](https://github.com/SlopDotCash/slopdotcash/blob/9015a8062182ef6e709b2e1488366676dc5f4f5d/spec/fees/feeReport.md?plain=1#L232) |
| [PatchBond](https://github.com/PatchBond/patchbond) (NEAR) | Mostly the project, with a cut for the platform |
| [CodeReserve](https://news.ycombinator.com/item?id=46847310), as announced | The maintainer |

If someone gains from a lost deposit, contributors have to trust them not to call good work spam. Here nobody gains.

## Tests and security

* **375 automated tests:** 51 for the contract, 100 for the command and MCP server, 208 for the GitHub Action, 16 for the website. All run on every push, with type checks and a linter.
* **The tests are tested.** [`break-the-contract.py`](scripts/break-the-contract.py) breaks the contract in 34 ways, one at a time. The tests catch all 34.
* **Every transaction we cite is checked.** [`verify-evidence.mjs`](scripts/verify-evidence.mjs) compares each one with the live network: the call, the money moved and the contract's code.
* **[Threat model](docs/THREAT_MODEL.md):** who could attack what, which test covers it, and what a contract cannot prevent. It hasn't had an outside audit.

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

Built with AI coding agents for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail), all of it during the hackathon. Arrabon was called Submission Bond until 23 December 2026, so some code and the sandbox keep that name.

[MIT licence](LICENSE)
