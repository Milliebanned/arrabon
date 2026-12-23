import { fill, type Fields } from "./guide.js";

for (const pre of document.querySelectorAll("pre")) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Copy";
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pre.querySelector("code")!.textContent!);
      button.textContent = "Copied";
    } catch {
      getSelection()!.selectAllChildren(pre.querySelector("code")!);
      button.textContent = "Selected";
    }
    setTimeout(() => {
      button.textContent = "Copy";
    }, 1800);
  });
  pre.append(button);
}

// The project's own details flow into every command on the page.
const input = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
const update = () => {
  const values = fill({ repo: input("f-repo").value, amount: input("f-amount").value, token: input("f-token").value, days: input("f-days").value });
  for (const el of document.querySelectorAll<HTMLElement>("[data-v]")) el.textContent = values[el.dataset["v"] as keyof Fields];
};
for (const id of ["f-repo", "f-amount", "f-token", "f-days"]) input(id).addEventListener("input", update);
update();

const links = new Map([...document.querySelectorAll<HTMLAnchorElement>("nav a")].map((a) => [document.getElementById(a.hash.slice(1))!, a]));
const mark = () => {
  let now: HTMLAnchorElement | undefined;
  for (const [el, a] of links) if (el.getBoundingClientRect().top < innerHeight * 0.3) now = a;
  for (const a of links.values()) a === now ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current");
};
addEventListener("scroll", mark, { passive: true });
mark();
