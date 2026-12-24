// The app's pages. Each is a short file in src/app/, placed inside src/app/layout.html, and gets its own address.
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`src/app/${name}.html`, import.meta.url), "utf8").trimEnd();

/** name: [title, what the menu calls it, description] */
export const APP_PAGES = {
  index: ["App", "", "Protect a GitHub project with a refundable deposit on Stellar, or pay one. For people and AI agents."],
  project: ["Protect your project", "Protect a project", "Choose the deposit newcomers lock before you review their work, and add the bot to your GitHub project."],
  agent: ["Let your AI agent pay", "AI agents", "Give your AI agent a test account and a spending limit, so it can pay deposits by itself."],
  "agent-project": ["Let your AI agent protect your project", "", "Paste one message into your coding agent. It saves your rules on Stellar and adds the Arrabon bot to your GitHub project."],
  try: ["Try a deposit from both sides", "Try it", "Lock a test deposit as the contributor, then decide on it as the maintainer. No wallet needed."],
  post: ["Post a deposit", "Post a deposit", "Lock the refundable deposit a project asked you for."],
  check: ["Check a deposit", "Check a deposit", "See where a deposit is, accept it, mark it as spam or send an overdue refund."],
};

/** Where a page lives in the built site: app/index.html, app/project/index.html and so on. */
export const appPath = (name) => (name === "index" ? "app/index.html" : `app/${name}/index.html`);

export function appPage(name) {
  const [title, , description] = APP_PAGES[name];
  const toApp = name === "index" ? "" : "../";
  const nav = Object.entries(APP_PAGES)
    .filter(([, [, label]]) => label)
    .map(([to, [, label]]) => `<a href="${toApp}${to}/"${to === name ? ' aria-current="page"' : ""}>${label}</a>`)
    .join("");
  const values = { title, description, nav, page: name, up: `${toApp}../`, main: read(name) };
  return read("layout").replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]) + "\n";
}
