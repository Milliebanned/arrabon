import { hero } from "./scene-hero.js";
import { calm } from "./scene-kit.js";
import { network } from "./scene-network.js";
import { vault, type Ending } from "./scene-vault.js";

const el = (id: string) => document.getElementById(id)!;
/** Every scene is an extra: without WebGL the page keeps its picture and its words. */
const attempt = (f: () => void) => {
  try {
    f();
  } catch (e) {
    console.warn("3D is off:", e);
  }
};

attempt(() => hero(el("ground")));
attempt(() => {
  const play = vault(el("vault"), { sender: el("tag-sender"), contract: el("tag-contract") });
  const chosen = () => document.querySelector<HTMLInputElement>("input[name=end]:checked")!.id.slice(4) as Ending;
  for (const input of document.querySelectorAll("input[name=end]")) input.addEventListener("change", () => play(chosen()));
  const seen = new IntersectionObserver(([e]) => {
    if (!e!.isIntersecting) return;
    seen.disconnect();
    play(chosen());
  }, { threshold: 0.5 });
  seen.observe(el("vault"));
});
attempt(() => network(el("network")));

// Cards lean towards the pointer.
if (!calm && matchMedia("(hover: hover)").matches)
  for (const card of document.querySelectorAll<HTMLElement>(".tilt > li")) {
    card.addEventListener("pointermove", (e) => {
      const b = card.getBoundingClientRect();
      card.style.setProperty("--x", `${(((e.clientX - b.left) / b.width) * 2 - 1) * 9}deg`);
      card.style.setProperty("--y", `${(1 - ((e.clientY - b.top) / b.height) * 2) * 9}deg`);
    });
    card.addEventListener("pointerleave", () => {
      card.style.setProperty("--x", "0deg");
      card.style.setProperty("--y", "0deg");
    });
  }
