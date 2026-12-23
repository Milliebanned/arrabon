import { nativeTokenId, newNonce, TESTNET, txExplorerUrl, type Bond, type Signer } from "../../client/src/browser.js";
import { client, errorText, fund, nowSecs, testSigner } from "./app.js";
import { $, busy, h, link, show } from "./dom.js";
import { duration, STAGE_TEXT, stageOf, decimal } from "./format.js";

const XLM = nativeTokenId(TESTNET.passphrase);
const DEPOSIT = 50_000_000n;
const WINDOW = 60n;

/** One full round on the real testnet contract: a made-up repo, two throwaway accounts, one deposit, three endings. */
export function startPlayground(): void {
  const log = $("play-log");
  const stage = $("play-stage");
  const actions = $("play-actions");
  const track = $("play-track");
  let you: Signer, maintainer: Signer;
  let repo = "";
  let bond: Bond | undefined;
  let bondId = "";
  let timer: ReturnType<typeof setInterval> | undefined;
  let acting = false;

  const note = (text: string, hash?: string) => {
    const li = h("li", {}, `${text} `, hash ? link(txExplorerUrl(hash), "see it on the network") : null);
    log.append(li);
    return li;
  };
  const step = async <T>(doing: string, done: string, work: () => Promise<T>): Promise<T> => {
    const li = note(doing);
    li.className = "doing";
    try {
      const r = await work();
      const hash = (r as { hash?: string } | undefined)?.hash;
      li.className = "done";
      show(li, `${done} `, hash ? link(txExplorerUrl(hash), "see it on the network") : null);
      return r;
    } catch (e) {
      li.className = "failed";
      show(li, `${doing.replace("…", "")}: ${errorText(e)}`);
      throw e;
    }
  };

  const draw = () => {
    if (!bond) {
      track.dataset.at = "you";
      return;
    }
    const s = stageOf(bond, nowSecs());
    track.dataset.at = s === "waiting" || s === "due" ? "contract" : s === "slashed" ? "locked" : "you";
    track.dataset.stage = s;
    const left = Number(bond.deadline) - nowSecs();
    stage.textContent = s === "waiting" ? `The maintainer has ${duration(left)} left to decide.` : STAGE_TEXT[s];
    for (const b of actions.querySelectorAll("button")) {
      const kind = b.dataset.kind;
      b.disabled = acting || (kind === "again" ? s === "waiting" || s === "due" : kind === "silence" ? s !== "due" : s !== "waiting");
      if (kind === "silence" && !acting) b.textContent = s === "waiting" ? `Say nothing (${Math.max(0, Math.ceil(left))} s)` : "Take the refund";
    }
    if (s !== "waiting" && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const act = (label: string, done: string, work: () => Promise<{ hash?: string }>) => async () => {
    if (acting) return;
    acting = true;
    draw();
    try {
      await step(`${label}…`, done, work);
    } catch {
      // the log line already says what went wrong; re-read the chain below in case it did land
    }
    try {
      bond = await client.getBond(bondId);
    } catch (e) {
      note(`Could not re-read the deposit: ${errorText(e)}`);
    }
    acting = false;
    draw();
  };

  const round = async () => {
    log.replaceChildren();
    bond = undefined;
    delete track.dataset.stage;
    show(actions);
    draw();
    stage.textContent = "Setting up two free test accounts and a practice project. This takes about 15 seconds.";
    you = testSigner("you");
    maintainer = testSigner("maintainer");
    await step("Getting free test money for both accounts…", "Both test accounts are ready.", () => Promise.all([fund(you.publicKey), fund(maintainer.publicKey)]));
    if (!repo) {
      const name = `practice/${newNonce().slice(0, 12)}`;
      await step("The maintainer writes the rules…", "Rules saved: 5 XLM deposit, 60 seconds to decide.", () =>
        client.registerRepo(maintainer, { repo: name, token: XLM, minAmount: DEPOSIT, timeoutSecs: WINDOW }),
      );
      repo = name;
    }
    const posted = await step("The contributor locks 5 XLM…", "5 XLM is locked in the contract.", () =>
      client.postBond(you, { repo, maintainer: maintainer.publicKey, githubLogin: "practice", expectedToken: XLM, cap: DEPOSIT }),
    );
    bondId = posted.bondId;
    bond = await client.getBond(bondId);
    show(
      actions,
      h("button", { type: "button", "data-kind": "accept", class: "good", onclick: act("The maintainer accepts", "Accepted. The 5 XLM went back to the contributor.", () => client.accept(maintainer, bondId)) }, "Accept it"),
      h("button", { type: "button", "data-kind": "slash", class: "bad", onclick: act("The maintainer marks it as spam", "Marked as spam. The 5 XLM is locked in the contract for good. Nobody gets it.", () => client.slash(maintainer, bondId)) }, "Mark as spam"),
      h("button", { type: "button", "data-kind": "silence", onclick: act("Asking for the refund", "Refunded. Nobody had to approve it.", () => client.claimTimeout(you, bondId)) }, "Say nothing"),
      h("button", { type: "button", "data-kind": "again", class: "quiet", onclick: () => void begin() }, "Play again"),
    );
    draw();
    timer = setInterval(draw, 500);
  };

  const begin = async (b?: HTMLButtonElement) => {
    try {
      await (b ? busy(b, "Working…", round) : round());
    } catch (e) {
      stage.textContent = `That did not work: ${errorText(e)}`;
      show(actions, h("button", { type: "button", class: "primary", onclick: () => void begin() }, "Try again"));
    }
  };

  const start = $<HTMLButtonElement>("play-start");
  start.addEventListener("click", () => void begin(start));
  start.disabled = false; // it does nothing until this script has loaded
  $("play-amount").textContent = `${decimal(DEPOSIT)} XLM`;
}
