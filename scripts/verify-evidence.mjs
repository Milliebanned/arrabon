#!/usr/bin/env node
// One-command check of the on-chain evidence in deployments.json.
//   node scripts/verify-evidence.mjs            checks Horizon (live network) and evidence/tx/*.json
//   node scripts/verify-evidence.mjs --offline  checks only the archived copies in evidence/tx
// Needs Node 18+; no dependencies.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dep = JSON.parse(readFileSync(join(root, "deployments.json"), "utf8"));
const offline = process.argv.includes("--offline");
const HORIZON = "https://horizon-testnet.stellar.org";
let failed = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const bad = (m) => { failed++; console.log(`  FAIL  ${m}`); };

async function get(path) {
  const r = await fetch(HORIZON + path);
  if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`);
  return r.json();
}

console.log(`contract ${dep.contract} on ${dep.network}${offline ? " (offline: archived copies only)" : ""}`);
console.log("transactions");
for (const t of dep.transactions) {
  const file = join(root, "evidence", "tx", `${t.id}.json`);
  let archived = null;
  if (existsSync(file)) archived = JSON.parse(readFileSync(file, "utf8"));
  if (!archived) bad(`${t.id}: no archived copy in evidence/tx`);
  else if (archived.hash !== t.hash || archived.successful !== true) bad(`${t.id}: archived copy does not match`);
  if (offline) { if (archived) ok(`${t.id} ${t.hash.slice(0, 12)} (archived, ledger ${archived.ledger}) ${t.what}`); continue; }
  try {
    const live = await get(`/transactions/${t.hash}`);
    if (live.successful) ok(`${t.id} ${t.hash.slice(0, 12)} ledger ${live.ledger} ${live.created_at} ${t.what}`);
    else bad(`${t.id}: transaction failed on chain`);
  } catch (e) { bad(`${t.id}: ${e.message}`); }
}
if (!offline) {
  console.log("BOND test token: the slashed deposit must be in the maintainer's account");
  const { code, issuer } = dep.testToken;
  for (const [who, min] of Object.entries(dep.minimumBondBalances)) {
    try {
      const acct = await get(`/accounts/${dep.accounts[who]}`);
      const b = acct.balances.find((x) => x.asset_code === code && x.asset_issuer === issuer);
      if (b && Number(b.balance) >= Number(min)) ok(`${who}: ${b.balance} ${code} (at least ${min})`);
      else bad(`${who}: expected at least ${min}, found ${b ? b.balance : "no trustline"}`);
    } catch (e) { bad(`${who}: ${e.message}`); }
  }
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
