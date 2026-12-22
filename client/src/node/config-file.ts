import { readFileSync } from "node:fs";
import { ConfigError } from "../errors.js";
import { parseRepoConfigFile } from "../repofile.js";
import type { RepoConfigFile } from "../types.js";

export function loadRepoConfigFile(path: string): RepoConfigFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new ConfigError(`Cannot read config file "${path}": ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  return parseRepoConfigFile(text);
}
