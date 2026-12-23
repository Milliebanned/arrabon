export interface Fields {
  repo: string;
  amount: string;
  token: string;
  days: string;
}

/** What the guide's commands show. Text that is not a plain value never reaches a command somebody may paste into a terminal. */
export function fill(f: Fields): Fields {
  const repo = f.repo.trim().replace(/^https:\/\/github\.com\//i, "").replace(/(\.git)?\/*$/, "");
  const amount = f.amount.trim();
  const days = f.days.trim();
  return {
    repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : "owner/name",
    amount: /^\d{1,9}(\.\d{1,7})?$/.test(amount) && Number(amount) > 0 ? amount : "5",
    token: f.token === "USDC" ? "USDC" : "XLM",
    days: /^\d{1,2}$/.test(days) && Number(days) >= 1 && Number(days) <= 30 ? days : "14",
  };
}
