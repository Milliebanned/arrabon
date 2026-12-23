import { Asset, StrKey } from "@stellar/stellar-sdk";
import { formatAmount } from "./amount.js";
import { TESTNET } from "./constants.js";
import { ValidationError } from "./errors.js";

/** Contract id of native XLM on the network with this passphrase. */
export function nativeTokenId(passphrase: string): string {
  return Asset.native().contractId(passphrase);
}

/** Contract id of Circle's test USDC. */
export function usdcTokenId(): string {
  return new Asset("USDC", TESTNET.usdcIssuer).contractId(TESTNET.passphrase);
}

/** "XLM" or "USDC" for the two tokens we know by contract id, undefined for anything else (a token's own claimed symbol is not trustworthy). */
export function tokenSymbol(token: string, passphrase: string): "XLM" | "USDC" | undefined {
  if (token === nativeTokenId(passphrase)) return "XLM";
  return token === usdcTokenId() ? "USDC" : undefined;
}

/** "XLM", "USDC" or a C... token contract, as people type it. */
export function parseToken(text: string, passphrase: string): string {
  const t = text.trim();
  if (t.toUpperCase() === "XLM") return nativeTokenId(passphrase);
  if (t.toUpperCase() === "USDC") return usdcTokenId();
  if (!StrKey.isValidContract(t)) throw new ValidationError('The token must be "XLM", "USDC" or a C... token contract.');
  return t;
}

/** "10.0000000 XLM" or "10.0000000 of token C...". */
export function describeAmount(units: bigint, token: string, passphrase: string): string {
  const symbol = tokenSymbol(token, passphrase);
  return `${formatAmount(units)} ${symbol ?? `of token ${token}`}`;
}
