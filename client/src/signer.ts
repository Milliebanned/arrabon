import { Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { ConfigError } from "./errors.js";

export type SignResult = string | { signedTxXdr: string; signerAddress?: string | undefined; error?: unknown };

/** Same shape as Freighter's and Stellar Wallets Kit's signTransaction. */
export type SignTransaction = (xdr: string, opts: { networkPassphrase: string; address: string }) => Promise<SignResult>;

/** Something that can sign a transaction for one account: a local key or a wallet. */
export interface Signer {
  readonly publicKey: string;
  signTransaction: SignTransaction;
}

function checkAddress(publicKey: string): string {
  if (!StrKey.isValidEd25519PublicKey(publicKey)) throw new ConfigError("Not a valid Stellar account address (expected G... with 56 characters).");
  return publicKey;
}

/** Signer backed by a wallet, e.g. `externalSigner(address, freighter.signTransaction)`. */
export function externalSigner(publicKey: string, signTransaction: SignTransaction): Signer {
  return { publicKey: checkAddress(publicKey), signTransaction };
}

/** Signer that can only simulate. Used for dry runs without a key. */
export function publicKeyOnly(publicKey: string): Signer {
  return {
    publicKey: checkAddress(publicKey),
    signTransaction: async () => {
      throw new ConfigError("Only a public key was given, so this can simulate but not sign.");
    },
  };
}

/** Keeps the key in a private field so it cannot show up in logs or JSON. */
class KeypairSigner implements Signer {
  readonly #kp: Keypair;
  constructor(kp: Keypair) {
    this.#kp = kp;
  }
  get publicKey(): string {
    return this.#kp.publicKey();
  }
  async signTransaction(xdr: string, opts: { networkPassphrase: string }): Promise<string> {
    const tx = TransactionBuilder.fromXDR(xdr, opts.networkPassphrase);
    tx.sign(this.#kp);
    return tx.toXDR();
  }
  toJSON(): string {
    return `[Signer ${this.publicKey}]`;
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.toJSON();
  }
}

export function signerFromSecret(secret: string): Signer {
  const s = secret.trim();
  if (!StrKey.isValidEd25519SecretSeed(s)) {
    // Never echo the value: it may be a secret that was put in the wrong place.
    throw new ConfigError("The secret key is not a valid Stellar secret key (expected S... with 56 characters).");
  }
  return new KeypairSigner(Keypair.fromSecret(s));
}

/** A new random secret key. The caller decides where it is kept. */
export function newSecret(): string {
  return Keypair.random().secret();
}
