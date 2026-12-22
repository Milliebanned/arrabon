import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { ConfigError } from "../errors.js";
import { signerFromSecret, type Signer } from "../signer.js";

/** Where `bondctl setup` keeps its testnet key unless told otherwise. */
export const defaultKeyFile = () => join(homedir(), ".submission-bond", "testnet.key");

export interface SecretSource {
  /** Explicit path (--key-file). Wins over the environment. */
  keyFile?: string | undefined;
  env: Record<string, string | undefined>;
  /** Used only if it exists and nothing else is set. */
  fallbackKeyFile?: string | undefined;
  warn?: ((message: string) => void) | undefined;
}

function fromFile(path: string, warn: SecretSource["warn"]): Signer {
  let raw: string;
  try {
    if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) {
      warn?.(`warning: key file ${path} is readable by other users; run chmod 600 on it.`);
    }
    raw = readFileSync(path, "utf8");
  } catch (e) {
    throw new ConfigError(`Cannot read key file "${path}": ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  return signerFromSecret(raw);
}

/** Order: explicit key file, BOND_SECRET_KEY, BOND_KEY_FILE, fallback file. Never an argument value. */
export function loadSigner(src: SecretSource): Signer {
  if (src.keyFile) return fromFile(src.keyFile, src.warn);
  const secret = src.env.BOND_SECRET_KEY?.trim();
  if (secret) return signerFromSecret(secret);
  const envFile = src.env.BOND_KEY_FILE?.trim();
  if (envFile) return fromFile(envFile, src.warn);
  if (src.fallbackKeyFile && existsSync(src.fallbackKeyFile)) return fromFile(src.fallbackKeyFile, src.warn);
  throw new ConfigError('No key found. Run "bondctl setup" to create a testnet key, or use --key-file <path>, BOND_KEY_FILE or BOND_SECRET_KEY.');
}

/** Use the key in `path`, creating it (mode 0600, never overwriting) if the file does not exist. The secret is never returned. */
export function loadOrCreateKeyFile(path: string, warn?: SecretSource["warn"]): { signer: Signer; created: boolean } {
  if (existsSync(path)) return { signer: fromFile(path, warn), created: false };
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, Keypair.random().secret() + "\n", { mode: 0o600, flag: "wx" });
  } catch (e) {
    throw new ConfigError(`Cannot create key file "${path}": ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  return { signer: fromFile(path, warn), created: true };
}
