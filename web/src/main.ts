import { contractExplorerUrl } from "../../client/src/browser.js";
import { client } from "./app.js";
import { startCheck } from "./check.js";
import { $, copyButton, h } from "./dom.js";
import { prefillFrom } from "./format.js";
import { taskPage } from "./forward.js";
import { startPlayground } from "./play.js";
import { startPost } from "./post.js";
import { startProject } from "./project.js";

const prefill = prefillFrom(location.search);
const pages: Record<string, () => void> = {
  index: () => {
    const to = taskPage(location.search, location.hash);
    if (to) location.replace(to);
  },
  project: startProject,
  try: startPlayground,
  post: () => startPost(prefill),
  check: () => startCheck(prefill),
};

$<HTMLAnchorElement>("contract-link").href = contractExplorerUrl(client.contractId);
for (const pre of document.querySelectorAll("pre[data-copy]")) pre.after(h("p", {}, copyButton(pre.textContent!)));
pages[document.body.dataset.page!]?.();
