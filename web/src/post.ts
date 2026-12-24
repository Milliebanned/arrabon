import { loadRepoPolicy, TESTNET, toBondError, txExplorerUrl, type RepoPolicy, type RepoRecord, type Signer } from "../../client/src/browser.js";
import { client, errorText, walletSigner, fund, nowSecs, store, testSigner } from "./app.js";
import { $, busy, copyButton, h, link, show, walletHint } from "./dom.js";
import { depositToPay, duration, itemUrl, newIssueUrl, record, when, decimal, type Prefill } from "./format.js";
import { SANDBOX, symbolOf } from "./config.js";

export function startPost(prefill: Prefill, onPosted: () => void): void {
  const form = $<HTMLFormElement>("post-form");
  const repoInput = $<HTMLInputElement>("post-repo");
  const loginInput = $<HTMLInputElement>("post-login");
  const rulesBox = $("post-rules");
  const result = $("post-result");
  repoInput.value = prefill.repo ?? SANDBOX;
  loginInput.value = prefill.login ?? "";
  let request = 0;

  const lookUp = async () => {
    const mine = ++request;
    show(result);
    show(rulesBox, h("p", { class: "muted" }, "Reading the project's rules…"));
    const repo = repoInput.value.trim().toLowerCase();
    try {
      const policy = await loadRepoPolicy(client, repo);
      const rec = await client.getRecord(repo, policy.file.maintainer);
      if (mine !== request) return; // a newer lookup has started
      drawRules(repo, policy, rec);
    } catch (e) {
      if (mine === request) show(rulesBox, h("p", { class: "error" }, errorText(e)));
    }
  };

  const drawRules = (repo: string, { file, rules }: RepoPolicy, rec: RepoRecord) => {
    const window = Number(rules.timeoutSecs);
    if (!rules.active) return show(rulesBox, h("p", {}, "This project is not taking deposits right now, so you do not need one."));
    const symbol = symbolOf(rules.token);
    if (!symbol) return show(rulesBox, h("p", {}, "This project asks for a token this page does not know. It handles XLM and USDC. The command line tool handles other tokens."));
    const units = depositToPay(rules.minAmount, repo === prefill.repo ? prefill.amount : undefined);
    const amount = `${decimal(units)} ${symbol}`;
    const wallet = h("input", { type: "radio", name: "payer", value: "wallet" });
    const lock = h("button", { type: "button", class: "primary" }, `Lock ${amount}`);
    show(
      rulesBox,
      h(
        "dl",
        { class: "facts" },
        h("dt", {}, "Deposit"),
        h("dd", {}, `${amount}, free test money${units > rules.minAmount ? `. The usual deposit is ${decimal(rules.minAmount)} ${symbol}. The bot's comment asked for more on #${prefill.item}, because nobody has decided yet on earlier submissions from the same person` : ""}`),
        h("dt", {}, "You get it back"),
        h("dd", {}, `When the maintainer accepts, or if there is no decision in ${duration(window)} (${when(nowSecs() + window)} if you lock it now).`),
        h("dt", {}, "You lose it"),
        h("dd", {}, "Only if the maintainer marks it as spam. There is no appeal. It is then locked in the contract for good, so nobody gains from it."),
        h("dt", {}, "Track record"),
        h("dd", {}, record(rec)),
      ),
      h(
        "fieldset",
        {},
        h("legend", {}, "Pay from"),
        h("label", {}, h("input", { type: "radio", name: "payer", value: "test", checked: true }), " A free test account kept in this browser"),
        h("label", {}, wallet, " My Varial wallet, set to Test Net"),
      ),
      lock,
    );
    lock.addEventListener("click", () => void busy(lock, "Locking… this takes a few seconds", () => post(lock, repo, file.maintainer, rules, units, () => {
      if (!wallet.checked) return Promise.resolve(testSigner("you"));
      show(result, walletHint());
      return walletSigner();
    })));
  };

  const post = async (lock: HTMLElement, repo: string, maintainer: string, rules: RepoPolicy["rules"], amount: bigint, getSigner: () => Promise<Signer>) => {
    const login = loginInput.value.trim().replace(/^@/, "");
    if (!login) {
      show(result, h("p", { class: "error" }, "Enter the GitHub user name of the person who opens the issue or pull request."));
      loginInput.focus();
      return;
    }
    show(result);
    try {
      const signer = await getSigner();
      await fund(signer.publicKey);
      if (symbolOf(rules.token) === "USDC") {
        const held = await client.tokenBalance(signer.publicKey, rules.token);
        if (held === null) await client.trustToken(signer, rules.token);
        if ((held ?? 0n) < amount) return drawNeedsUsdc(signer.publicKey, amount, held ?? 0n);
      }
      const pending = store.pending(client.contractId, signer.publicKey, repo, login);
      const earlier = pending.get();
      const r = await client.postBond(signer, {
        repo,
        maintainer,
        githubLogin: login,
        expectedToken: rules.token,
        amount,
        cap: amount,
        maxLockupSecs: rules.timeoutSecs,
        ...(earlier ? { nonce: earlier } : {}),
        onPrepared: (p) => pending.set(p.nonce),
      });
      store.addDeposit({ bondId: r.bondId, repo, login, nonce: r.nonce, at: Date.now() });
      pending.clear();
      onPosted();
      rulesBox.querySelector("fieldset")?.remove(); // done: do not invite a second deposit
      lock.remove();
      drawDone(repo, r.marker, r.bondId, r.hash, r.alreadyPosted);
    } catch (e) {
      const err = toBondError(e);
      show(
        result,
        h("p", { class: "error" }, err.message),
        err.recovery?.submitted === "maybe" && h("p", {}, "The deposit may still have gone through. Press the button again: it checks first and will not lock a second one."),
      );
    }
  };

  /** Circle's faucet asks for a person, so the page can only say where to go and with which address. */
  const drawNeedsUsdc = (address: string, amount: bigint, held: bigint) => {
    const box = h(
      "div",
      { class: "done-box", tabindex: "-1" },
      h("h3", {}, "Get free test USDC first"),
      h("p", {}, `This account holds ${decimal(held)} USDC and the deposit is ${decimal(amount)} USDC. Nothing has been locked. Open Circle's faucet, choose Stellar Testnet and paste this address:`),
      h("p", { class: "marker" }, h("code", {}, address), copyButton(address)),
      h("p", { class: "row" }, link(TESTNET.usdcFaucetUrl, "Open Circle's faucet"), " Then come back and press the lock button again."),
    );
    show(result, box);
    box.focus();
  };

  const drawDone = (repo: string, marker: string, bondId: string, hash: string | undefined, already: boolean) => {
    const here = prefill.item !== undefined && prefill.repo === repo;
    const box = h(
      "div",
      { class: "done-box", tabindex: "-1" },
      h("h3", {}, already ? "Your earlier deposit was already locked" : "Deposit locked"),
      h("p", {}, here ? "Last step: edit the description of your submission and paste this on a line of its own." : "Last step: put this on a line of its own in the description of your issue or pull request."),
      h("p", { class: "marker" }, h("code", {}, marker), copyButton(marker)),
      h(
        "p",
        { class: "row" },
        here ? link(itemUrl(repo, prefill.item!), `Open submission #${prefill.item}`) : link(newIssueUrl(repo, marker), "Open a new issue with it filled in"),
        hash ? link(txExplorerUrl(hash), "See the transaction") : null,
        h("a", { href: `?bond=${bondId}#check` }, "Follow this deposit"),
      ),
    );
    show(result, box);
    box.focus();
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void lookUp();
  });
  repoInput.addEventListener("input", () => {
    request++; // never leave another project's rules next to a changed name
    show(rulesBox);
    show(result);
  });
  void lookUp();
}
