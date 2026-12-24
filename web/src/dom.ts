type Child = Node | string | null | undefined | false;
type Props = Record<string, string | boolean | ((e: Event) => void) | undefined>;

/** Build an element. Text always goes in as text, never as HTML, because most of it comes from outside. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

export const show = (parent: HTMLElement, ...children: Child[]) => parent.replaceChildren(...children.filter((c): c is Node | string => !!c));

export const link = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

/** A wallet window can open behind the browser, so say where to look. */
export const walletHint = () => h("p", { class: "muted" }, "Approve it in Varial. If you don't see its window, look behind this one or press the Varial icon in your browser's toolbar.");

export function copyButton(text: string): HTMLButtonElement {
  const b = h("button", { type: "button", class: "small" }, "Copy");
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = "Copied";
    } catch {
      b.textContent = "Select it and copy";
    }
    setTimeout(() => (b.textContent = "Copy"), 2000);
  });
  return b;
}

/** Run one action at a time per button: disabled and relabelled while busy, always restored. */
export async function busy(b: HTMLButtonElement, label: string, work: () => Promise<void>): Promise<void> {
  if (b.disabled) return;
  const was = b.textContent;
  b.disabled = true;
  b.textContent = label;
  try {
    await work();
  } finally {
    b.disabled = false;
    b.textContent = was;
  }
}
