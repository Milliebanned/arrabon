import { ContractError, formatDuration, parseToken, projectFiles, TESTNET, txExplorerUrl, type RepoConfig } from "../../client/src/browser.js";
import mainWorkflow from "../../action/examples/arrabon.yml";
import pullWorkflow from "../../action/examples/arrabon-pr.yml";
import { client, errorText, fund, walletSigner } from "./app.js";
import { symbolOf } from "./config.js";
import { $, busy, copyButton, h, link, show, walletHint } from "./dom.js";
import { decimal, newFileUrl } from "./format.js";
import { projectFrom, type Project } from "./guide.js";

/** "Protect your project": the same setup as "arrabon init", signed in the maintainer's own wallet. */
export function startProject(): void {
  const form = $<HTMLFormElement>("project-form");
  const button = $<HTMLButtonElement>("project-go");
  const result = $("project-result");
  const value = (id: string) => $<HTMLInputElement | HTMLSelectElement>(id).value;
  const fail = (text: string) => show(result, h("p", { class: "error" }, text));

  const terms = (r: Pick<RepoConfig, "minAmount" | "token" | "timeoutSecs">) => `${decimal(r.minAmount)} ${symbolOf(r.token) ?? "of another token"}, with ${formatDuration(r.timeoutSecs)} to decide`;

  /** Runs one signed step; the wallet is asked again each time, so the account shown is the account used. */
  const sign = (b: HTMLButtonElement, p: Project, change: boolean) =>
    busy(b, "Waiting for Varial…", async () => {
      show(result, walletHint());
      try {
        const token = parseToken(p.token, TESTNET.passphrase);
        const signer = await walletSigner();
        await fund(signer.publicKey);
        const now = await client.getRepo(p.repo, signer.publicKey).catch((e: unknown) => {
          if (e instanceof ContractError && e.code === 2) return undefined; // not registered yet
          throw e;
        });
        const wanted = { maintainer: signer.publicKey, token, minAmount: p.minAmount, timeoutSecs: p.timeoutSecs, active: true };
        if (!now) {
          const tx = await client.registerRepo(signer, { repo: p.repo, token, minAmount: p.minAmount, timeoutSecs: p.timeoutSecs });
          return drawDone(p, wanted, "Your rules are saved on Stellar", tx.hash);
        }
        if (now.token !== token) return fail(`This account already registered ${p.repo} with ${symbolOf(now.token) ?? "another token"}. The currency cannot be changed later.`);
        const same = now.active && now.minAmount === p.minAmount && now.timeoutSecs === p.timeoutSecs;
        if (same) return drawDone(p, now, "Your rules were already saved on Stellar");
        if (!change) return drawChange(p, now, wanted);
        const tx = await client.updateRepo(signer, { repo: p.repo, minAmount: p.minAmount, timeoutSecs: p.timeoutSecs, active: true });
        drawDone(p, wanted, "Your rules are changed on Stellar", tx.hash);
      } catch (e) {
        fail(errorText(e));
      }
    });

  const drawChange = (p: Project, now: RepoConfig, wanted: RepoConfig) => {
    const b = h("button", { type: "button", class: "primary" }, "Change the rules");
    b.addEventListener("click", () => void sign(b, p, true));
    const box = h(
      "div",
      { class: "done-box", tabindex: "-1" },
      h("h3", {}, `${p.repo} is already registered`),
      h("p", {}, `Now: ${terms(now)}${now.active ? "" : " (switched off)"}. New: ${terms(wanted)}. Deposits that are already locked stay as they were.`),
      b,
    );
    show(result, box);
    box.focus();
  };

  const drawDone = (p: Project, rules: RepoConfig, title: string, hash?: string) => {
    const examples = { "arrabon.yml": mainWorkflow, "arrabon-pr.yml": pullWorkflow };
    const files = projectFiles({ contract: client.contractId, repo: p.repo, maintainer: rules.maintainer, token: rules.token }, new Date(), (w) => examples[w]);
    const box = h(
      "div",
      { class: "done-box", tabindex: "-1" },
      h("h3", {}, title),
      h("p", {}, `${p.repo} asks newcomers for ${terms(rules)}. `, hash ? link(txExplorerUrl(hash), "See the transaction") : null),
      h("h3", {}, "Add three files to your project"),
      h("p", {}, `The bot starts working once these are on the ${p.branch} branch. Each link opens GitHub with the file filled in. Press Commit changes there. If a file already exists, keep yours.`),
      h(
        "ol",
        { class: "files" },
        ...files.map(([path, text]) =>
          h("li", {}, link(newFileUrl(p.repo, p.branch, path, text), path), h("details", {}, h("summary", {}, "Show the file"), h("pre", {}, h("code", {}, text)), copyButton(text))),
        ),
      ),
      h("p", {}, "Then ", h("a", { href: "../../docs/#allow" }, "allow the pull request check on GitHub"), "."),
      h("h3", {}, "Accept work or mark it as spam"),
      h("p", {}, "Open a deposit under ", h("a", { href: "../check/" }, "Check a deposit"), " and sign with this same Varial account. No other account can decide for your project."),
    );
    show(result, box);
    box.focus();
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    let p: Project;
    try {
      p = projectFrom({ repo: value("project-repo"), amount: value("project-amount"), token: value("project-token"), days: value("project-days"), branch: value("project-branch") });
    } catch (err) {
      return fail(errorText(err));
    }
    void sign(button, p, false);
  });
  form.addEventListener("input", () => show(result)); // never leave another project's files next to changed text
  button.disabled = false;
}
