import { createBondClient, ensureFunded, externalSigner, newSecret, signerFromSecret, TESTNET, toBondError, type Signer } from "../../client/src/browser.js";
import { getNetwork, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";
import { Store } from "./store.js";

export const client = createBondClient();
export const store = new Store(localStorage);

/** Test accounts that live only in this browser. "you" posts deposits, "maintainer" is the other side of the demo. */
export const testSigner = (who: "you" | "maintainer"): Signer => signerFromSecret(store.secret(who, newSecret));

/** Give an account free test XLM if it does not exist yet. */
export const fund = (address: string) => ensureFunded(client, address);

export async function freighterSigner(): Promise<Signer> {
  const c = await isConnected();
  if (c.error || !c.isConnected) throw new Error("Freighter was not found in this browser. Install it from freighter.app, or use the free test account.");
  const access = await requestAccess();
  if (access.error || !access.address) throw new Error("Freighter did not share an address.");
  const net = await getNetwork();
  if (net.error || net.networkPassphrase !== TESTNET.passphrase) throw new Error("Freighter is set to another network. Switch it to Test Net and try again.");
  return externalSigner(access.address, async (xdr, opts) => {
    const r = await signTransaction(xdr, opts);
    return r.error ? { signedTxXdr: "", error: r.error } : { signedTxXdr: r.signedTxXdr, signerAddress: r.signerAddress };
  });
}

export const errorText = (e: unknown) => toBondError(e).message;
export const nowSecs = () => Date.now() / 1000;
