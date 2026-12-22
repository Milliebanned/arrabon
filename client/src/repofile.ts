import { readFileSync } from "node:fs";
import { StrKey } from "@stellar/stellar-sdk";
import { TESTNET } from "./constants.js";
import { ConfigError } from "./errors.js";
import { validateRepo } from "./id.js";
import type { RepoConfigFile } from "./types.js";

function str(o: Record<string, unknown>, k: string): string {
  const v = o[k];
  if (typeof v !== "string" || v === "") throw new ConfigError(`submission-bond.json: "${k}" must be a non-empty string.`);
  return v;
}

function strList(o: Record<string, unknown>, k: string, fallback: string[]): string[] {
  const v = o[k];
  if (v === undefined) return fallback;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new ConfigError(`submission-bond.json: "${k}" must be a list of strings.`);
  return v as string[];
}

/** Parse and validate the repo config file contents (SPEC section 5). Requires lowercase repo, valid G.../C... addresses. */
export function parseRepoConfigFile(text: string): RepoConfigFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ConfigError("submission-bond.json is not valid JSON.");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError("submission-bond.json must be a JSON object.");
  const o = raw as Record<string, unknown>;
  if (o.version !== 1) throw new ConfigError('submission-bond.json: "version" must be 1.');
  const network = typeof o.network === "string" ? o.network : "testnet";
  if (network !== "testnet") throw new ConfigError(`submission-bond.json: unsupported network "${network}".`);
  const repo = str(o, "repo");
  if (repo !== repo.toLowerCase()) throw new ConfigError('submission-bond.json: "repo" must be written in lowercase.');
  validateRepo(repo);
  const maintainer = str(o, "maintainer");
  if (!StrKey.isValidEd25519PublicKey(maintainer)) throw new ConfigError('submission-bond.json: "maintainer" is not a valid G... address.');
  const token = str(o, "token");
  if (!StrKey.isValidContract(token)) throw new ConfigError('submission-bond.json: "token" is not a valid C... contract id.');
  const contract = str(o, "contract");
  if (!StrKey.isValidContract(contract)) throw new ConfigError('submission-bond.json: "contract" is not a valid C... contract id.');
  const grace = o.graceHours === undefined ? 24 : o.graceHours;
  if (typeof grace !== "number" || !Number.isFinite(grace) || grace < 0) throw new ConfigError('submission-bond.json: "graceHours" must be a non-negative number.');
  return {
    version: 1,
    network: "testnet",
    rpcUrl: typeof o.rpcUrl === "string" && o.rpcUrl !== "" ? o.rpcUrl : TESTNET.rpcUrl,
    contract,
    repo,
    maintainer,
    token,
    trusted: strList(o, "trusted", []),
    trustedAssociations: strList(o, "trustedAssociations", ["OWNER", "MEMBER", "COLLABORATOR"]),
    graceHours: grace,
  };
}

export function loadRepoConfigFile(path: string): RepoConfigFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new ConfigError(`Cannot read config file "${path}": ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  return parseRepoConfigFile(text);
}
