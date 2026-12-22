import type { BondClient } from "../client.js";
import { TESTNET } from "../constants.js";
import { RpcError } from "../errors.js";
import type { FetchLike } from "../github.js";
import type { NativeAccount } from "../transport.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Make sure a testnet account exists, asking Friendbot for free test XLM if it does not. */
export async function ensureFunded(client: BondClient, address: string, opts: { fetch?: FetchLike | undefined; retryMs?: number } = {}): Promise<{ account: NativeAccount; funded: boolean }> {
  const before = await client.nativeAccount(address);
  if (before) return { account: before, funded: false };

  let problem = "";
  try {
    const res = await (opts.fetch ?? fetch)(`${TESTNET.friendbotUrl}/?addr=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) problem = `Friendbot answered ${res.status}`;
  } catch (e) {
    problem = `Friendbot could not be reached (${(e as Error).message})`;
  }
  // The account decides, not Friendbot's answer: it can time out after having funded the account.
  for (let i = 0; i < 10; i++) {
    const account = await client.nativeAccount(address);
    if (account) return { account, funded: true };
    if (problem && i >= 3) break;
    await sleep(opts.retryMs ?? 1500);
  }
  throw new RpcError(`${problem || "Friendbot answered, but the account has not appeared yet"}. Run "bondctl setup" again in a minute; the same key will be used.`);
}
