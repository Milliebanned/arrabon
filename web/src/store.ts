/** Everything this page remembers, all of it in this browser only. */
export interface SavedDeposit {
  bondId: string;
  repo: string;
  login: string;
  nonce: string;
  at: number;
}

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const DEPOSITS = "submission-bond.deposits";
const pendingKey = (contract: string, payer: string, repo: string, login: string) => `submission-bond.pending|${contract}|${payer}|${repo}|${login.toLowerCase()}`;

export class Store {
  constructor(private readonly kv: KV) {}

  /**
   * The nonce of an attempt that has not been seen to succeed. It is saved before signing: if the page is closed or the
   * network drops, trying again uses the same nonce and so can never lock a second deposit.
   */
  pending(contract: string, payer: string, repo: string, login: string) {
    const key = pendingKey(contract, payer, repo, login);
    return {
      get: () => this.kv.getItem(key) ?? undefined,
      set: (nonce: string) => this.kv.setItem(key, nonce),
      clear: () => this.kv.removeItem(key),
    };
  }

  deposits(): SavedDeposit[] {
    try {
      const v: unknown = JSON.parse(this.kv.getItem(DEPOSITS) ?? "[]");
      if (!Array.isArray(v)) return [];
      return v.filter((d): d is SavedDeposit => typeof d?.bondId === "string" && /^[0-9a-f]{64}$/.test(d.bondId) && typeof d.repo === "string" && typeof d.login === "string");
    } catch {
      return [];
    }
  }

  addDeposit(d: SavedDeposit): void {
    this.kv.setItem(DEPOSITS, JSON.stringify([d, ...this.deposits().filter((x) => x.bondId !== d.bondId)].slice(0, 20)));
  }

  secret(name: string, create: () => string): string {
    const key = `submission-bond.testkey.${name}`;
    const old = this.kv.getItem(key);
    if (old && /^S[A-Z2-7]{55}$/.test(old)) return old;
    const made = create();
    this.kv.setItem(key, made);
    return made;
  }
}
