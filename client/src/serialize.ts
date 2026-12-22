import { formatAmount } from "./amount.js";
import { tokenSymbol } from "./tokens.js";
import type { Bond, RepoConfig } from "./types.js";

const symbol = (token: string, passphrase: string) => {
  const s = tokenSymbol(token, passphrase);
  return s ? { tokenSymbol: s } : {};
};

/** JSON-safe copy: big integers become strings (amounts in smallest units). */
export function serializeRepo(r: RepoConfig, passphrase: string) {
  return {
    maintainer: r.maintainer, token: r.token, ...symbol(r.token, passphrase), slashTo: r.slashTo,
    minAmount: r.minAmount.toString(), minAmountFormatted: formatAmount(r.minAmount), timeoutSecs: r.timeoutSecs.toString(), active: r.active,
  };
}

export function serializeBond(b: Bond, passphrase: string) {
  return {
    repo: b.repo, payer: b.payer, maintainer: b.maintainer, token: b.token, ...symbol(b.token, passphrase), slashTo: b.slashTo,
    amount: b.amount.toString(), amountFormatted: formatAmount(b.amount),
    createdAt: b.createdAt.toString(), deadline: b.deadline.toString(),
    deadlineIso: new Date(Number(b.deadline) * 1000).toISOString(), status: b.status,
  };
}
