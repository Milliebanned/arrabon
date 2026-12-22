import { formatAmount } from "./amount.js";
import type { Bond, RepoConfig } from "./types.js";

export function serializeRepo(r: RepoConfig) {
  return { maintainer: r.maintainer, token: r.token, minAmount: r.minAmount.toString(), minAmountFormatted: formatAmount(r.minAmount), timeoutSecs: r.timeoutSecs.toString(), active: r.active };
}
export function serializeBond(b: Bond) {
  return {
    repo: b.repo, payer: b.payer, maintainer: b.maintainer, token: b.token,
    amount: b.amount.toString(), amountFormatted: formatAmount(b.amount),
    createdAt: b.createdAt.toString(), deadline: b.deadline.toString(),
    deadlineIso: new Date(Number(b.deadline) * 1000).toISOString(), status: b.status,
  };
}

