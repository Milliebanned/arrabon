import { appLink } from "./forward.js";
import { startMotion } from "./motion.js";

const to = appLink(location.search, location.hash);
if (to) location.replace(to);
else if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
  addEventListener("DOMContentLoaded", () => {
    const root = document.documentElement;
    root.classList.add("anim");
    try {
      startMotion(root);
    } catch (e) {
      root.classList.remove("anim"); // never leave words hidden
      throw e;
    }
  });
