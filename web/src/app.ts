import { createBondClient, ensureFunded, externalSigner, newSecret, signerFromSecret, TESTNET, toBondError, type Signer } from "../../client/src/browser.js";
import { getNetwork, isConnected, requestAccess, signTransaction } from "@stellar/varial-sdk";
import { Store } from "./store.js";

export const client = createBondClient();
export const store = new Store(localStorage);

/** Test accounts that live only in this browser. "you" posts deposits, "maintainer" is the other side of the demo. */
export const testSigner = (who: "you" | "maintainer"): Signer => signerFromSecret(store.secret(who, newSecret));

/** Give an account free test XLM if it does not exist yet. */
export const fund = (address: string) => ensureFunded(client, address);

export async function walletSigner(): Promise<Signer> {
  const c = await isConnected();
  if (c.error || !c.isConnected) throw new Error("Varial was not found in this browser. Install it from varialwallet.com, or use the free test account.");
  const wrongNetwork = "Varial is set to another network. Switch it to Test Net and try again.";
  // Before asking to connect: nobody should be asked to approve something that cannot work.
  const before = await getNetwork();
  if (!before.error && before.networkPassphrase !== TESTNET.passphrase) throw new Error(wrongNetwork);
  const access = await requestAccess();
  if (access.error || !access.address) throw new Error("Varial did not share an address.");
  const net = await getNetwork(); // again: it can be switched while the wallet is open
  if (net.error || net.networkPassphrase !== TESTNET.passphrase) throw new Error(wrongNetwork);
  return externalSigner(access.address, async (xdr, opts) => {
    const r = await signTransaction(xdr, opts);
    return r.error ? { signedTxXdr: "", error: r.error } : { signedTxXdr: r.signedTxXdr, signerAddress: r.signerAddress };
  });
}

export const errorText = (e: unknown) => toBondError(e).message;
export const nowSecs = () => Date.now() / 1000;
