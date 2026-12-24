import { orbit } from "./scene-end.js";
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

attempt(() => {
  const step = hero(el("ground"));
  for (const who of ["human", "agent"] as const) el(`who-${who}`).addEventListener("change", () => step(who));
});
attempt(() => {
  const play = vault(el("vault"), { sender: el("tag-sender"), contract: el("tag-contract") });
  const chosen = () => document.querySelector<HTMLInputElement>("input[name=end]:checked")!.id.slice(4) as Ending;
  // The vault plays through every result by itself, until somebody picks one.
  const order: Ending[] = ["held", "yes", "none", "spam"];
  let visible = false;
  let touched = calm;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const queue = (secs: number) => {
    clearTimeout(timer);
    if (touched) return;
    timer = setTimeout(() => {
      if (visible && !document.hidden && !document.documentElement.classList.contains("halt")) {
        const e = order[(order.indexOf(chosen()) + 1) % order.length]!;
        document.querySelector<HTMLInputElement>(`#end-${e}`)!.checked = true;
        play(e);
        queue(e === "none" || e === "spam" ? 8 : 6);
      } else queue(1);
    }, secs * 1000);
  };
  for (const input of document.querySelectorAll("input[name=end]"))
    input.addEventListener("change", () => {
      touched = true;
      clearTimeout(timer);
      play(chosen());
    });
  new IntersectionObserver(([e]) => {
    visible = e!.isIntersecting;
  }, { threshold: 0.4 }).observe(el("vault"));
  const seen = new IntersectionObserver(([e]) => {
    if (!e!.isIntersecting) return;
    seen.disconnect();
    play(chosen());
    queue(4.5);
  }, { threshold: 0.5 });
  seen.observe(el("vault"));
});
attempt(() => network(el("network")));
attempt(() => orbit(el("orbit")));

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
