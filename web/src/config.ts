import { tokenSymbol, TESTNET } from "../../client/src/browser.js";

/** "XLM" or "USDC", or undefined for a token this page does not know. */
export const symbolOf = (token: string) => tokenSymbol(token, TESTNET.passphrase);
export const SANDBOX = "milliebanned/submission-bond-sandbox";
