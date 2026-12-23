/** Makes the page move: words rise into place, drawings run while they are on screen, numbers count. */
export function startMotion(root: HTMLElement): void {
  const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
  const later = (el: HTMLElement | SVGElement, secs: number) => el.style.setProperty("--i", `${secs.toFixed(2)}s`);

  // A drawing's pieces take turns; the page's security rules allow no inline styles, so the class says which turn.
  for (const el of document.querySelectorAll<SVGElement>(".fig [class*=k]")) {
    const turn = /(?:^| )k(\d+)/.exec(el.getAttribute("class")!)?.[1];
    if (turn) el.style.setProperty("--k", turn);
  }

  const heads = all("h1, h2");
  for (const h of heads) {
    let n = 0;
    const split = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE)
        (node as Text).replaceWith(
          ...node.textContent!.split(/(\s+)/).filter(Boolean).map((word) => {
            if (!word.trim()) return " ";
            const clip = document.createElement("span");
            const inner = document.createElement("span");
            clip.className = "w";
            inner.textContent = word;
            later(inner, (h.tagName === "H1" ? 0.15 : 0) + n++ * 0.07);
            clip.append(inner);
            return clip;
          }),
        );
      else for (const child of [...node.childNodes]) split(child);
    };
    split(h);
    h.classList.add("split", "away");
  }
  const word = document.querySelector<HTMLElement>(".word")!;
  const letters = [...word.textContent!].map((c, i) => {
    const s = document.createElement("span");
    s.textContent = c;
    later(s, i * 0.06);
    return s;
  });
  word.replaceChildren(...letters);
  word.classList.add("away");

  const parts = all("header, .who-for, .lead, .hero .cta, .strip li, main .sub, .vault, .flow, .grid > li, .pays > div, .network, main .hint, .more, .end .cta, footer > p:not(.word)");
  for (const el of parts) {
    const among = [...el.parentElement!.children].filter((x) => x.tagName === el.tagName).indexOf(el);
    const hero = el.closest(".hero");
    later(el, el.matches("li, .pays > div") ? among * 0.1 + (hero ? 0.7 : 0) : el.matches(".lead") ? 0.45 : el.matches(".cta") ? (hero ? 0.6 : 0.2) : 0.1);
    el.classList.add("wait");
  }
  const arrive = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      if (e.target.classList.contains("wait")) e.target.classList.add("come");
      e.target.classList.remove("wait", "away");
      arrive.unobserve(e.target);
    }
  }, { rootMargin: "0px" });
  for (const el of [...parts, ...heads, word]) arrive.observe(el);

  const count = (el: Element) => {
    const { from = "0", to = "0", after = "" } = (el as HTMLElement | SVGElement).dataset;
    const digits = to.split(".")[1]?.length ?? 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - t0) / 1900));
      const v = Number(from) + (Number(to) - Number(from)) * (1 - (1 - t) ** 4);
      el.textContent = v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + after;
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  // Side by side, a row of drawings runs as one; stacked on a phone, each runs when you reach it.
  const wide = matchMedia("(min-width: 62.01rem)").matches;
  const run = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting === target.classList.contains("on")) continue;
      target.classList.toggle("on", isIntersecting);
      if (isIntersecting) target.querySelectorAll(".count").forEach(count);
    }
  }, { threshold: 0.2 });
  for (const group of all("[data-play]")) for (const el of wide || group.matches("dl") ? [group] : group.querySelectorAll(":scope > li, li")) run.observe(el);

  const still = document.querySelector<HTMLButtonElement>("#still")!;
  still.hidden = false;
  still.addEventListener("click", () => {
    still.textContent = root.classList.toggle("halt") ? "Play motion" : "Pause motion";
  });
}
