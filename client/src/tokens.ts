import { Asset } from "@stellar/stellar-sdk";
import { formatAmount } from "./amount.js";

/** Contract id of native XLM on the network with this passphrase. */
export function nativeTokenId(passphrase: string): string {
  return Asset.native().contractId(passphrase);
}

/** "XLM" for the native asset, undefined for anything else (a token's own claimed symbol is not trustworthy). */
export function tokenSymbol(token: string, passphrase: string): string | undefined {
  return token === nativeTokenId(passphrase) ? "XLM" : undefined;
}

/** "10.0000000 XLM" or "10.0000000 of token C...". */
export function describeAmount(units: bigint, token: string, passphrase: string): string {
  const symbol = tokenSymbol(token, passphrase);
  return `${formatAmount(units)} ${symbol ?? `of token ${token}`}`;
}
