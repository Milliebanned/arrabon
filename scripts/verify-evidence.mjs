#!/usr/bin/env node
// Checks the on-chain evidence in deployments.json. Node 18+, no dependencies.
//   node scripts/verify-evidence.mjs            asks the live network
//   node scripts/verify-evidence.mjs --offline  checks only the archived copies in evidence/tx
// For each transaction: it succeeded, called our contract with the stated function, and moved exactly the stated money.
// Live runs also check that the contract still runs the Wasm with the stated hash.
import { readFileSync } from "node:fs";

const file = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const dep = file("deployments.json");
const offline = process.argv.includes("--offline");
const HORIZON = "https://horizon-testnet.stellar.org";
const RPC = "https://soroban-testnet.stellar.org";

/** The 32 raw bytes inside a C... or G... address (base32: 1 version byte, 32 bytes, 2 checksum bytes). */
function rawId(address) {
  let bits = "";
  for (const c of address) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g).slice(1, 33).map((b) => parseInt(b, 2)));
}

/** Public servers sometimes drop or limit a request, so each one gets four tries. A wrong answer is never retried. */
async function json(url, init, tries = 4) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000), ...init });
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
    return await r.json();
  } catch (e) {
    if (tries <= 1) throw e;
    await new Promise((done) => setTimeout(done, (5 - tries) * 1000 + Math.random() * 1000));
    return json(url, init, tries - 1);
  }
}

function problems(expected, { transaction, operation }) {
  const bad = [];
  if (transaction.hash !== expected.hash) bad.push("wrong hash");
  if (transaction.successful !== true) bad.push("the transaction failed");
  if (operation.transaction_hash !== expected.hash) bad.push("the operation belongs to another transaction");
  if (expected.call === null) return bad; // the deployment itself: the Wasm check below covers what was deployed
  const [target, name] = (operation.parameters ?? []).map((p) => Buffer.from(p.value, "base64"));
  if (!target?.includes(rawId(dep.contract))) bad.push("it called another contract");
  const called = name?.subarray(8).toString().replace(/\0+$/, "");
  if (called !== expected.call) bad.push(`it called ${called}, not ${expected.call}`);
  const moves = (operation.asset_balance_changes ?? []).map(({ from, to, amount, asset_type, asset_code, asset_issuer }) => ({ from, to, amount, asset_type, ...(asset_code ? { asset_code, asset_issuer } : {}) }));
  if (JSON.stringify(moves) !== JSON.stringify(expected.moves)) bad.push("different money moved");
  return bad;
}

async function live(hash) {
  const [transaction, ops] = await Promise.all([json(`${HORIZON}/transactions/${hash}`), json(`${HORIZON}/transactions/${hash}/operations`)]);
  return { transaction, operation: ops._embedded.records[0] };
}

async function liveWasm() {
  // Ledger key: contract data (6), contract address (1), its id, "instance" key (20), persistent (1).
  const int = (n) => Buffer.from([0, 0, 0, n]);
  const key = Buffer.concat([int(6), int(1), rawId(dep.contract), int(20), int(1)]).toString("base64");
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [key] } });
  const r = await json(RPC, { method: "POST", headers: { "content-type": "application/json" }, body });
  const entry = r.result?.entries?.[0];
  return entry && Buffer.from(entry.xdr, "base64").includes(Buffer.from(dep.wasmHash, "hex")) ? [] : ["a different Wasm, or no contract, was found"];
}

const who = (a) => (a === dep.contract ? "contract" : a === dep.accounts.maintainer ? "MAINTAINER" : `${a.slice(0, 5)}...`);

async function check(line, work) {
  try {
    return { line, bad: await work() };
  } catch (e) {
    return { line, bad: [e.message] };
  }
}

console.log(`Contract ${dep.contract} on ${dep.network}${offline ? " (archived copies only)" : ""}\n`);
const checks = offline ? [] : [check(`The live contract runs Wasm ${dep.wasmHash.slice(0, 12)}...`, liveWasm)];
for (const t of dep.transactions) {
  const line = t.what + (t.call === "slash" ? "\n        0 XLM paid out" : "") + t.moves.map((m) => `\n        ${m.amount} ${m.asset_code ?? "XLM"}: ${who(m.from)} -> ${who(m.to)}`).join("");
  checks.push(
    check(line, async () => [
      ...problems(t, file(`evidence/tx/${t.id}.json`)).map((b) => `archived copy: ${b}`),
      ...(offline ? [] : problems(t, await live(t.hash))),
    ]),
  );
}

let failed = 0;
for (const { line, bad } of await Promise.all(checks)) {
  if (bad.length > 0) failed++;
  console.log(`${bad.length ? "FAIL  " : "ok    "}  ${line}${bad.map((b) => `\n        ! ${b}`).join("")}`);
}
console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exitCode = failed ? 1 : 0;
