#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { createStellarClient } from "./index.js";
import { runCli } from "./node/cli-core.js";

const interactive = process.stdin.isTTY === true && process.stderr.isTTY === true;

process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env,
  stdout: (t) => void process.stdout.write(t),
  stderr: (t) => void process.stderr.write(t),
  makeClient: (input) => createStellarClient(input, process.env),
  ...(interactive
    ? {
        confirm: async (question: string) => {
          const rl = createInterface({ input: process.stdin, output: process.stderr });
          try {
            return /^y(es)?$/i.test((await rl.question(question)).trim());
          } finally {
            rl.close();
          }
        },
      }
    : {}),
});
