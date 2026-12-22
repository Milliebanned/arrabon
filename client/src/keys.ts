import { readFileSync, statSync } from "node:fs";
import { Keypair, StrKey, type Transaction } from "@stellar/stellar-sdk";
import { ConfigError } from "./errors.js";

/** Signs transactions. The secret never leaves this object and is hidden from logs and JSON. */
export interface Signer {
  readonly publicKey: string;
  sign(tx: Transaction): void;
}

class KeypairSigner implements Signer {
  readonly #kp: Keypair;
  constructor(kp: Keypair) {
    this.#kp = kp;
  }
  get publicKey(): string {
    return this.#kp.publicKey();
  }
  sign(tx: Transaction): void {
    tx.sign(this.#kp);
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

export interface SecretSource {
  keyFile?: string | undefined;
  /** Name of the environment variable to read. Default BOND_SECRET_KEY. */
  envVar?: string | undefined;
  env: Record<string, string | undefined>;
  warn?: ((message: string) => void) | undefined;
}

/** Load a signer from a key file (takes precedence) or from an environment variable. Never from an argument value. */
export function loadSigner(src: SecretSource): Signer {
  if (src.keyFile) {
    let raw: string;
    try {
      const st = statSync(src.keyFile);
      if (process.platform !== "win32" && (st.mode & 0o077) !== 0) {
        src.warn?.(`warning: key file ${src.keyFile} is readable by other users; run chmod 600 on it.`);
      }
      raw = readFileSync(src.keyFile, "utf8");
    } catch (e) {
      throw new ConfigError(`Cannot read key file "${src.keyFile}": ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
    }
    return signerFromSecret(raw);
  }
  const name = src.envVar ?? "BOND_SECRET_KEY";
  const v = src.env[name];
  if (!v || v.trim() === "") {
    throw new ConfigError(`No secret key: set the ${name} environment variable or pass --key-file <path>. Secret keys are never accepted as command-line arguments.`);
  }
  return signerFromSecret(v);
}
