import { TESTNET, txExplorerUrl, type Bond, type Signer, type TxResult } from "../../client/src/browser.js";
import { client, errorText, walletSigner, fund, nowSecs, store, testSigner } from "./app.js";
import { $, busy, h, link, show, walletHint } from "./dom.js";
import { duration, short, STAGE_TEXT, stageOf, when, decimal, type Prefill } from "./format.js";
import { symbolOf } from "./config.js";

export function startCheck(prefill: Prefill): { refreshList: () => void } {
  const form = $<HTMLFormElement>("check-form");
  const input = $<HTMLInputElement>("check-id");
  const out = $("check-result");
  const list = $("check-list");
  let request = 0;

  const look = async (after?: string) => {
    const mine = ++request;
    const id = input.value.trim().toLowerCase();
    if (!after) show(out, h("p", { class: "muted" }, "Looking it up…"));
    try {
      const bond = await client.getBond(id);
      if (mine === request) draw(id, bond, after);
    } catch (e) {
      if (mine === request) show(out, h("p", { class: "error" }, errorText(e)));
    }
  };

  const draw = (id: string, bond: Bond, afterHash?: string) => {
    const stage = stageOf(bond, nowSecs());
    const msg = h("div", { role: "status" }, afterHash ? link(txExplorerUrl(afterHash), "See the transaction") : null);
    const run = (b: HTMLButtonElement, label: string, work: () => Promise<TxResult>) =>
      busy(b, label, async () => {
        show(msg);
        try {
          const r = await work();
          await look(r.hash);
        } catch (e) {
          show(msg, h("span", { class: "error" }, errorText(e)));
        }
      });
    /** The first press asks, the second acts: neither decision can be undone. */
    const decide = (label: string, cls: string, act: (s: Signer) => Promise<TxResult>) => {
      const b = h("button", { type: "button", class: cls }, label);
      let armed = false;
      b.addEventListener("click", () => {
        if (!armed) {
          armed = true;
          b.textContent = `${label}: press again to sign, it cannot be undone`;
          setTimeout(() => {
            armed = false;
            if (!b.disabled) b.textContent = label;
          }, 6000);
          return;
        }
        armed = false;
        b.textContent = label;
        void run(b, "Waiting for Varial…", async () => {
          show(msg, walletHint());
          return act(await walletSigner());
        });
      });
      return b;
    };
    const refund = h("button", { type: "button", class: "primary" }, "Send the refund");
    refund.addEventListener("click", () =>
      void run(refund, "Sending…", async () => {
        const s = testSigner("you"); // anyone may trigger it; the money can only go to the payer
        await fund(s.publicKey);
        return client.claimTimeout(s, id);
      }),
    );
    const left = Number(bond.deadline) - nowSecs();
    show(
      out,
      h("p", { class: `stage ${stage}` }, STAGE_TEXT[stage]),
      h(
        "dl",
        { class: "facts" },
        h("dt", {}, "Project"),
        h("dd", {}, bond.repo),
        h("dt", {}, "Amount"),
        h("dd", {}, `${decimal(bond.amount)} ${symbolOf(bond.token) ? `test ${symbolOf(bond.token)}` : `of token ${short(bond.token)}`}`),
        h("dt", {}, "Paid by"),
        h("dd", {}, link(`${TESTNET.explorerBase}/account/${bond.payer}`, short(bond.payer))),
        h("dt", {}, "Locked"),
        h("dd", {}, when(Number(bond.createdAt))),
        h("dt", {}, "Decision due"),
        h("dd", {}, `${when(Number(bond.deadline))}${stage === "waiting" ? ` (${duration(left)} left)` : ""}`),
      ),
      stage === "due" && h("p", {}, "Anyone can press this. The money can only go back to the person who paid."),
      stage === "due" && refund,
      stage === "waiting" &&
        h(
          "div",
          { class: "maintainer" },
          h("p", {}, `For the maintainer: sign with the Varial account ${short(bond.maintainer)}. The contract refuses anyone else.`),
          h("p", { class: "row" }, decide("Accept", "good", (s) => client.accept(s, id)), decide("Mark as spam", "bad", (s) => client.slash(s, id))),
        ),
      msg,
    );
  };

  const refreshList = () => {
    const mine = store.deposits();
    if (mine.length === 0) return show(list);
    show(
      list,
      h("h3", {}, "Locked from this browser"),
      h(
        "ul",
        {},
        ...mine.map((d) => {
          const b = h("button", { type: "button", class: "linkish" }, `${d.repo}, for ${d.login}`);
          b.addEventListener("click", () => {
            input.value = d.bondId;
            void look();
          });
          return h("li", {}, b, ` ${new Date(d.at).toLocaleDateString()}`);
        }),
      ),
    );
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void look();
  });
  refreshList();
  if (prefill.bond) {
    input.value = prefill.bond;
    void look();
  }
  return { refreshList };
}
