import { taskPage } from "./forward.js";
import { startMotion } from "./motion.js";

const to = taskPage(location.search, location.hash); // the app used to be the front page
if (to) location.replace(`app/${to}`);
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
