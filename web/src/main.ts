import { contractExplorerUrl } from "../../client/src/browser.js";
import { client } from "./app.js";
import { startCheck } from "./check.js";
import { $, copyButton } from "./dom.js";
import { prefillFrom } from "./format.js";
import { startPlayground } from "./play.js";
import { startProject } from "./project.js";
import { startPost } from "./post.js";

const prefill = prefillFrom(location.search);
$<HTMLAnchorElement>("contract-link").href = contractExplorerUrl(client.contractId);

// Someone sent here by a comment on their issue came to do one thing: show that first.
const first = prefill.bond ? "check" : prefill.repo ? "post" : undefined;
if (first) {
  document.body.classList.add("task");
  $("main").prepend($(first));
}

startPlayground();
const check = startCheck(prefill);
startPost(prefill, check.refreshList);
startProject();
$("agent-copy").prepend(copyButton($("agent-prompt").textContent!));
if (first) scrollTo(0, 0);
