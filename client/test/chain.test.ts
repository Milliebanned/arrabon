import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { expectedAuth } from "../src/auth-check.js";
import { BondError, type TransactionError, externalSigner, publicKeyOnly, usdcTokenId, type PostBondOptions } from "../src/index.js";
import { BOND_CONTRACT, CLASSIC_TOKEN, RpcServerDouble, XLM } from "./rpc-server-double.js";

const NONCE = "00112233445566778899aabbccddeeff";
let s: RpcServerDouble;
beforeEach(async () => void (s = await new RpcServerDouble().start()));
afterEach(() => s.stop());

const opts = (over: Partial<PostBondOptions> = {}): PostBondOptions => ({ repo: "acme/widgets", maintainer: s.maintainer, githubLogin: "octocat", ...over });
const failsWith = async (p: Promise<unknown>): Promise<BondError> => {
  const e = await p.then(() => assert.fail("expected an error"), (x: unknown) => x);
  assert.ok(e instanceof BondError, String(e));
  return e;
};

test("post: signs one transaction for exactly the intended call and reports hash, fee and contract", async () => {
  let prepared = "";
  const r = await s.client().postBond(s.signer(), opts({ onPrepared: (p) => void (prepared = `${p.contract} ${p.hash} ${p.maxFeeStroops}`) }));
  assert.equal(s.sent.length, 1);
  assert.equal(r.hash, Buffer.from(s.sent[0]!.hash()).toString("hex"));
  assert.equal(prepared, `${BOND_CONTRACT} ${r.hash} ${r.maxFeeStroops}`, "everything is known before signing");
  assert.ok(s.payer.verify(s.sent[0]!.hash(), s.sent[0]!.signatures[0]!.signature));
  assert.deepEqual(s.lastCall(), {
    method: "post_bond",
    types: ["scvBytes", "scvString", "scvAddress", "scvAddress", "scvAddress", "scvI128", "scvU64"],
    values: [new Uint8Array(Buffer.from(r.bondId, "hex")), "acme/widgets", s.maintainer, XLM, s.payer.publicKey(), s.minAmount, 259_200n],
  });
});

test("register, update and slash send exactly the contract's arguments, in order", async () => {
  const me = s.payer.publicKey();
  await s.client().registerRepo(s.signer(), { repo: "Acme/Widgets", token: XLM, minAmount: 5n, timeoutSecs: 60n });
  assert.deepEqual(s.lastCall(), { method: "register_repo", types: ["scvString", "scvAddress", "scvAddress", "scvI128", "scvU64"], values: ["acme/widgets", me, XLM, 5n, 60n] });
  await s.client().updateRepo(s.signer(), { repo: "Acme/Widgets", minAmount: 6n, timeoutSecs: 61n, active: false });
  assert.deepEqual(s.lastCall(), { method: "update_repo", types: ["scvString", "scvAddress", "scvI128", "scvU64", "scvBool"], values: ["acme/widgets", me, 6n, 61n, false] });
  const { bondId } = await s.client().postBond(s.signer(), opts());
  s.bonds.get(bondId)!.maintainer = me;
  await s.client().slash(s.signer(), bondId);
  assert.deepEqual(s.lastCall(), { method: "slash", types: ["scvBytes"], values: [new Uint8Array(Buffer.from(bondId, "hex"))] });
});

// --- finding 1: hostile auth trees -----------------------------------------------------------------------------

const root = (e: xdr.SorobanAuthorizationEntry[]) => e[0]!.rootInvocation;
const transferTo = (to: string, amount: bigint, token = XLM) =>
  root(expectedAuth({ contract: BOND_CONTRACT, method: "post_bond", args: [], transfer: { token, from: s.payer.publicKey(), to, amount } })).subInvocations[0]!;
const withSubs = (e: xdr.SorobanAuthorizationEntry[], subs: xdr.SorobanAuthorizedInvocation[]) => [
  new xdr.SorobanAuthorizationEntry({ credentials: e[0]!.credentials, rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: root(e).function, subInvocations: subs }) }),
];

const hostile: Record<string, RpcServerDouble["tamperAuth"]> = {
  "extra transfer of the whole balance to an attacker": (e) => withSubs(e, [...root(e).subInvocations, transferTo(s.attacker, 90_000_000_000n)]),
  "deposit redirected to an attacker": (e) => withSubs(e, [transferTo(s.attacker, s.minAmount)]),
  "larger deposit": (e) => withSubs(e, [transferTo(BOND_CONTRACT, s.minAmount * 100n)]),
  "different token": (e) => withSubs(e, [transferTo(BOND_CONTRACT, s.minAmount, CLASSIC_TOKEN)]),
  "transfer hidden one level deeper": (e) => withSubs(e, [new xdr.SorobanAuthorizedInvocation({ function: root(e).subInvocations[0]!.function, subInvocations: [transferTo(s.attacker, 1n)] })]),
  "second authorization entry": (e) => [...e, ...e],
  "no authorization at all": () => [],
};
for (const [name, tamper] of Object.entries(hostile)) {
  test(`hostile simulation is refused before signing: ${name}`, async () => {
    s.tamperAuth = tamper;
    const e = await failsWith(s.client().postBond({ ...s.signer(), publicKey: s.payer.publicKey(), signTransaction: async () => assert.fail("asked to sign") }, opts()));
    assert.equal(e.name, "AuthMismatch");
    assert.equal(s.sent.length, 0);
  });
}

test("functions that need no authority refuse to grant any; register, accept and slash may not move tokens", async () => {
  s.tamperAuth = () => expectedAuth({ contract: BOND_CONTRACT, method: "accept", args: [], transfer: { token: XLM, from: s.payer.publicKey(), to: s.attacker, amount: 1n } });
  assert.equal((await failsWith(s.client().claimTimeout(s.signer(), "ab".repeat(32)))).name, "AuthMismatch");
  assert.equal((await failsWith(s.client().bumpRepo(s.signer(), "acme/widgets", s.maintainer))).name, "AuthMismatch");
  assert.equal((await failsWith(s.client().registerRepo(s.signer(), { repo: "a/b", token: XLM, minAmount: 1n, timeoutSecs: 60n }))).name, "AuthMismatch");
  assert.equal(s.sent.length, 0);

  s.tamperAuth = (a) => a;
  const { bondId } = await s.client().postBond(s.signer(), opts());
  s.bonds.get(bondId)!.maintainer = s.payer.publicKey();
  s.tamperAuth = (e) => withSubs(e, [transferTo(s.attacker, 1n)]);
  assert.equal((await failsWith(s.client().accept(s.signer(), bondId))).name, "AuthMismatch");
  assert.equal((await failsWith(s.client().slash(s.signer(), bondId))).name, "AuthMismatch");
  assert.equal(s.sent.length, 1, "only the deposit was sent");
});

// --- finding 8: fee --------------------------------------------------------------------------------------------

test("a fee above the cap is refused before signing; the cap can be raised", async () => {
  s.resourceFee = "4200000000";
  const e = await failsWith(s.client().postBond(s.signer(), opts()));
  assert.equal(e.name, "FeeCapError");
  assert.match(e.message, /420\.0100000 XLM/);
  assert.equal(s.sent.length, 0);
  assert.ok((await s.client({}, { maxFee: "500" }).postBond(s.signer(), opts())).hash);
});

// --- findings 2 and 11: submit and poll ------------------------------------------------------------------------

test("a poll that fails after submit does not lose the bond: polling goes on until it is seen", async () => {
  s.poll = (n) => (n < 4 ? (n % 2 ? "http500" : "drop") : "ok");
  const r = await s.client().postBond(s.signer(), opts());
  assert.ok(r.hash);
  assert.equal(s.bonds.size, 1);
});

test("the connection drops while sending, but the transaction landed: success, one bond", async () => {
  s.send = () => ({ answer: "drop", lands: true });
  assert.ok((await s.client().postBond(s.signer(), opts())).hash);
  assert.equal(s.bonds.size, 1);
});

test("TRY_AGAIN_LATER re-sends the same signed transaction", async () => {
  s.send = (n) => (n < 3 ? { answer: "TRY_AGAIN_LATER", lands: false } : { answer: "ok", lands: true });
  await s.client().postBond(s.signer(), opts());
  assert.equal(new Set(s.sent.map((t) => t.toXDR())).size, 1);
  assert.equal(s.sends, 3);
});

test("an error answer after an uncertain send is not taken as a refusal", async () => {
  s.send = (n) => (n === 1 ? { answer: "drop", lands: false } : { answer: "ERROR", lands: true });
  assert.ok((await s.client().postBond(s.signer(), opts())).hash);
});

test("refused outright: REJECTED, safe to retry", async () => {
  s.send = () => ({ answer: "ERROR", lands: false });
  const e = (await failsWith(s.client().postBond(s.signer(), opts()))) as TransactionError;
  assert.equal(e.status, "REJECTED");
  assert.equal(e.recovery!.submitted, "no");
});

test("time limit passed on the ledger: EXPIRED, with nonce and hash", async () => {
  s.send = () => ({ answer: "ok", lands: false });
  s.closeTime = () => Math.floor(Date.now() / 1000) + 3600;
  const e = (await failsWith(s.client().postBond(s.signer(), opts({ nonce: NONCE })))) as TransactionError;
  assert.equal(e.status, "EXPIRED");
  assert.deepEqual([e.recovery!.nonce, e.recovery!.hash, e.recovery!.submitted], [NONCE, e.hash, "failed"]);
});

test("outcome unreadable: UNKNOWN carries nonce, marker, bond id and hash; retrying with the nonce finds the bond", async () => {
  s.poll = () => "http500";
  const e = (await failsWith(s.client({ txTimeoutSecs: 1 }).postBond(s.signer(), opts()))) as TransactionError;
  assert.equal(e.status, "UNKNOWN");
  const r = e.recovery!;
  assert.equal(r.submitted, "maybe");
  assert.equal(r.marker, `Bond-Nonce: ${r.nonce}`);
  assert.equal(r.hash, Buffer.from(s.sent[0]!.hash()).toString("hex"));
  assert.ok(s.bonds.has(r.bondId));

  s.poll = () => "ok";
  const before = s.sends;
  const again = await s.client().postBond(s.signer(), opts({ nonce: r.nonce }));
  assert.equal(again.alreadyPosted, true);
  assert.equal(again.bondId, r.bondId);
  assert.equal(s.sends, before, "nothing more was sent");
});

test("a retry with the nonce succeeds even when the first attempt used up the balance", async () => {
  await s.client().postBond(s.signer(), opts({ nonce: NONCE }));
  s.payerBalance = 10_000_000n;
  assert.equal((await s.client().postBond(s.signer(), opts({ nonce: NONCE }))).alreadyPosted, true);
});

test("included but failed: FAILED, no deposit locked", async () => {
  s.includedStatus = "FAILED";
  const e = (await failsWith(s.client().postBond(s.signer(), opts()))) as TransactionError;
  assert.equal(e.status, "FAILED");
  assert.equal(e.recovery!.submitted, "failed");
});

test("a bond id taken by somebody else gets a fresh nonce; our own is reused", async () => {
  const first = await s.client().postBond(s.signer(), opts({ nonce: NONCE }));
  s.bonds.get(first.bondId)!.payer = s.attacker;
  const second = await s.client().postBond(s.signer(), opts({ nonce: NONCE }));
  assert.equal(second.alreadyPosted, false);
  assert.notEqual(second.nonce, NONCE);
  assert.equal(second.marker, `Bond-Nonce: ${second.nonce}`);
});

// --- finding 6: who raised the error ---------------------------------------------------------------------------

test("token errors are not mistaken for bond contract errors with the same number", async () => {
  s.simError = { code: 10, by: XLM };
  assert.equal((await failsWith(s.client().postBond(s.signer(), opts()))).name, "InsufficientBalance");
  s.token = CLASSIC_TOKEN;
  s.simError = { code: 13, by: CLASSIC_TOKEN };
  assert.equal((await failsWith(s.client().postBond(s.signer(), opts()))).name, "NoTrustline");
  s.simError = { code: 13, by: BOND_CONTRACT };
  assert.equal((await failsWith(s.client().postBond(s.signer(), opts()))).name, "UnsupportedToken");
  s.simError = { code: 10, by: BOND_CONTRACT };
  assert.equal((await failsWith(s.client().postBond(s.signer(), opts()))).name, "RepoInactive");
});

test("funds are checked first: missing account, XLM reserve and fee, token balance", async () => {
  s.payerBalance = null;
  assert.equal((await failsWith(s.client().postBond(s.signer(), opts()))).name, "AccountNotFound");
  s.payerBalance = s.minAmount + 9_000_000n; // covers the deposit but not the 1 XLM reserve
  assert.match((await failsWith(s.client().postBond(s.signer(), opts()))).message, /reserve/);
  s.payerBalance = s.minAmount + 10_000_000n; // covers deposit and reserve but not the fee
  assert.match((await failsWith(s.client().postBond(s.signer(), opts()))).message, /for the fee/);
  s.payerBalance = 1_000_000_000n;
  s.token = CLASSIC_TOKEN;
  s.tokenBalance = 1n;
  assert.equal((await failsWith(s.client().postBond(s.signer(), opts()))).name, "InsufficientBalance");
  assert.equal(s.sent.length, 0);
});

// --- signers ---------------------------------------------------------------------------------------------------

test("a wallet-style signer works with both reply shapes", async () => {
  const sign = (x: string) => {
    const t = TransactionBuilder.fromXDR(x, Networks.TESTNET);
    t.sign(s.payer);
    return t.toXDR();
  };
  const seen: unknown[] = [];
  await s.client().postBond(externalSigner(s.payer.publicKey(), async (x, o) => (seen.push(o), { signedTxXdr: sign(x), signerAddress: s.payer.publicKey() })), opts());
  await s.client().postBond(externalSigner(s.payer.publicKey(), async (x) => sign(x)), opts());
  assert.deepEqual(seen, [{ networkPassphrase: Networks.TESTNET, address: s.payer.publicKey() }]);
  assert.equal(s.bonds.size, 2);
});

test("a wallet that declines, signs as another account or returns another transaction is refused", async () => {
  const run = (f: (x: string) => Promise<string | { signedTxXdr: string; error?: unknown }>) => failsWith(s.client().postBond(externalSigner(s.payer.publicKey(), f), opts()));
  assert.match((await run(async () => ({ signedTxXdr: "", error: { message: "User declined" } }))).message, /User declined/);
  assert.match((await run(async () => { throw new Error("popup closed"); })).message, /wallet did not sign: popup closed/);
  assert.match((await run(async (x) => { const t = TransactionBuilder.fromXDR(x, Networks.TESTNET); t.sign(Keypair.random()); return t.toXDR(); })).message, /not signed by/);
  let other = "";
  await s.client().bumpRepo(externalSigner(s.payer.publicKey(), async (x) => { const t = TransactionBuilder.fromXDR(x, Networks.TESTNET); t.sign(s.payer); return (other = t.toXDR()); }), "acme/widgets", s.maintainer);
  assert.equal((await run(async () => other)).name, "AuthMismatch");
  assert.equal(s.bonds.size, 0);
});

test("dry run works with a public key only and signs nothing", async () => {
  const r = await s.client().postBond(publicKeyOnly(s.payer.publicKey()), opts({ dryRun: true }));
  assert.equal(r.dryRun, true);
  assert.equal(r.hash, undefined);
  assert.equal(s.sends, 0);
});

test("cancelling in onPrepared signs nothing", async () => {
  await failsWith(s.client().postBond(s.signer(), opts({ onPrepared: async () => { throw new BondError("Cancelled", "no"); } })));
  assert.equal(s.sends, 0);
});

test("unknown extra fields from a newer contract are ignored", async () => {
  s.extraFields = true;
  const r = await s.client().postBond(s.signer(), opts());
  const c = await s.client().checkBond("acme/widgets", "octocat", r.nonce, s.maintainer);
  assert.equal(c.valid, true);
  assert.deepEqual(Object.keys(c.bond!).sort(), ["amount", "createdAt", "deadline", "maintainer", "payer", "repo", "status", "token"]);
  assert.deepEqual(Object.keys(c.repoConfig!).sort(), ["active", "maintainer", "minAmount", "timeoutSecs", "token"]);
});

test("setting an account up for a token asks the token contract for exactly that, and nothing else gets signed", async () => {
  const usdc = usdcTokenId();
  const r = await s.client().trustToken(s.signer(), usdc);
  assert.equal(r.contract, usdc);
  assert.deepEqual([s.lastCall().method, s.lastCall().values], ["trust", [s.payer.publicKey()]]);
  const before = s.sent.length;
  s.tamperAuth = (auth, { args }) => auth.concat(expectedAuth({ contract: usdc, method: "trust", args }));
  await assert.rejects(s.client().trustToken(s.signer(), usdc), { name: "AuthMismatch" });
  assert.equal(s.sent.length, before);
});

test("a token balance tells an account that is not set up from an empty one", async () => {
  const usdc = usdcTokenId();
  s.tokenBalance = 0n;
  assert.equal(await s.client().tokenBalance(s.payer.publicKey(), usdc), 0n);
  s.simError = { code: 13, by: usdc };
  assert.equal(await s.client().tokenBalance(s.payer.publicKey(), usdc), null);
  s.token = usdc;
  await assert.rejects(s.client().postBond(s.signer(), opts()), /setup --token USDC/);
});

// --- lost requests ---------------------------------------------------------------------------------------------

test("a lost question is asked again: one that is never answered, and one that breaks", async () => {
  for (const how of ["never", "drop", "http500"] as const) {
    s.requests = 0;
    s.lose = (n) => (n === 1 ? how : "ok");
    const rule = await s.client({ askAgainMs: 400, requestTimeoutMs: 5000 }).getRepo("acme/widgets", s.maintainer);
    assert.equal(rule.minAmount, s.minAmount, how);
    assert.equal(s.requests, 2, how);
  }
});

test("a server that stays broken is asked three times, then the error is reported", async () => {
  s.lose = () => "http500";
  const e = await failsWith(s.client({ askAgainMs: 400 }).getRepo("acme/widgets", s.maintainer));
  assert.match(e.message, /Could not get an answer from Stellar/);
  assert.equal(s.requests, 3);
});

test("a clear answer is not questioned: a missing account is asked for once", async () => {
  s.payerBalance = null;
  assert.equal(await s.client({ askAgainMs: 400 }).nativeAccount(s.payer.publicKey()), null);
  assert.equal(s.requests, 1);
});

test("posting survives lost questions and still sends one transaction", async () => {
  const seen = new Map<string, number>();
  s.lose = (_, method) => {
    seen.set(method, (seen.get(method) ?? 0) + 1);
    return seen.get(method) === 1 && ["getLedgerEntries", "simulateTransaction"].includes(method) ? "never" : "ok";
  };
  await s.client({ askAgainMs: 400, requestTimeoutMs: 5000, txTimeoutSecs: 10 }).postBond(s.signer(), opts());
  assert.equal(s.sent.length, 1);
});
