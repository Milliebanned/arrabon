#!/usr/bin/env node
import { runCli } from "./cli-core.js";
import { createStellarClient } from "./factory.js";

const code = await runCli(process.argv.slice(2), {
  env: process.env,
  stdout: (t) => void process.stdout.write(t),
  stderr: (t) => void process.stderr.write(t),
  makeClient: (input) => createStellarClient(input, process.env),
});
process.exitCode = code;
