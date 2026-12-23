import { appLink } from "./forward.js";

const to = appLink(location.search, location.hash);
if (to) location.replace(to);
