import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AmountCapError, CONTRACT_ERRORS, ContractError, RpcError, ValidationError, enforceCap, extractContractCode, formatAmount,
  parseAmount, parseDuration, resolveCap, toBondError, txExplorerUrl, contractExplorerUrl, TESTNET, describeAmount, nativeTokenId, parseToken, usdcTokenId,
} from "../src/index.js";

test("all contract error codes 1-13 map to named, readable messages", () => {
  const names = ["RepoAlreadyRegistered", "RepoNotFound", "BondAlreadyExists", "BondNotFound", "BondNotOpen", "AmountTooLow", "DecisionWindowClosed", "DecisionWindowStillOpen", "InvalidConfig", "RepoInactive", "TokenMismatch", "LockupTooLong", "UnsupportedToken"];
  for (let code = 1; code <= 13; code++) {
    const e = new ContractError(code);
    assert.equal(e.name, names[code - 1]);
    assert.equal(e.code, code);
    assert.ok(e.message.length > 20);
  }
  assert.equal(Object.keys(CONTRACT_ERRORS).length, 13);
});

test("unknown codes are reported, not hidden", () => {
  assert.match(new ContractError(14).message, /unknown error code 14/);
  assert.match(new ContractError(99).message, /unknown error code 99/);
});

test("contract codes are extracted from RPC error strings", () => {
  assert.equal(extractContractCode("HostError: Error(Contract, #6)\n\nEvent log"), 6);
  assert.equal(extractContractCode("Error(Contract,#10)"), 10);
  assert.equal(extractContractCode("Error(WasmVm, InvalidAction)"), undefined);
  const mapped = toBondError(new Error("simulation failed: HostError: Error(Contract, #7)"));
  assert.ok(mapped instanceof ContractError);
  assert.equal((mapped as ContractError).name, "DecisionWindowClosed");
  assert.ok(toBondError(new Error("socket hang up")) instanceof RpcError);
  const v = new ValidationError("x");
  assert.equal(toBondError(v), v);
});

test("amount parsing and formatting", () => {
  assert.equal(parseAmount("1"), 10_000_000n);
  assert.equal(parseAmount("1.5"), 15_000_000n);
  assert.equal(parseAmount("0.0000001"), 1n);
  assert.equal(parseAmount(2), 20_000_000n);
  assert.equal(parseAmount(" 10.25 "), 102_500_000n);
  assert.equal(formatAmount(15_000_000n), "1.5000000");
  assert.equal(formatAmount(1n), "0.0000001");
  assert.equal(formatAmount(0n), "0.0000000");
  assert.equal(formatAmount(parseAmount("123456.7654321")), "123456.7654321");
  for (const bad of ["", "0", "0.0", "-1", "1.00000001", "1e3", "abc", "1,5", ".5", "1."]) {
    assert.throws(() => parseAmount(bad), ValidationError, `should reject ${JSON.stringify(bad)}`);
  }
});

test("the spending cap comes only from the operator, never from the repo's minimum", () => {
  assert.equal(resolveCap(undefined), undefined);
  assert.equal(resolveCap(" "), undefined);
  assert.equal(resolveCap("12.5"), parseAmount("12.5"));
  assert.throws(() => resolveCap("lots"), /refusing to spend/);
  enforceCap(parseAmount("30"), parseAmount("30"));
  assert.throws(() => enforceCap(parseAmount("30.0000001"), parseAmount("30")), AmountCapError);
});

test("amounts beyond the contract's i128 are rejected", () => {
  assert.equal(parseAmount("17014118346046923173168730371588.4105727"), 2n ** 127n - 1n);
  assert.throws(() => parseAmount("17014118346046923173168730371588.4105728"), /larger than the contract/);
});

test("the InvalidConfig text states the contract's real limits", () => {
  assert.match(new ContractError(9).message, /3-128 characters.*30 days/);
  assert.match(new ContractError(13).message, /not a token contract/);
});

test("XLM is named only for the real native token contract", () => {
  assert.equal(nativeTokenId(TESTNET.passphrase), "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
  assert.equal(describeAmount(100_000_000n, nativeTokenId(TESTNET.passphrase), TESTNET.passphrase), "10.0000000 XLM");
  assert.equal(describeAmount(1n, "CXYZ", TESTNET.passphrase), "0.0000001 of token CXYZ");
});

test("durations", () => {
  assert.equal(parseDuration("90"), 90n);
  assert.equal(parseDuration("90s"), 90n);
  assert.equal(parseDuration("30m"), 1800n);
  assert.equal(parseDuration("24h"), 86400n);
  assert.equal(parseDuration("7d"), 604800n);
  assert.throws(() => parseDuration("1w"), ValidationError);
  assert.throws(() => parseDuration("-5"), ValidationError);
});

test("explorer links use stellar.expert testnet", () => {
  assert.equal(txExplorerUrl("abc"), "https://stellar.expert/explorer/testnet/tx/abc");
  assert.equal(contractExplorerUrl("CXYZ"), "https://stellar.expert/explorer/testnet/contract/CXYZ");
});

test("XLM and USDC are known by name; any other token is shown by its contract id", () => {
  const p = TESTNET.passphrase;
  assert.equal(usdcTokenId(), "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
  assert.deepEqual([parseToken("usdc", p), parseToken(" XLM ", p), parseToken(usdcTokenId(), p)], [usdcTokenId(), nativeTokenId(p), usdcTokenId()]);
  assert.equal(describeAmount(50_000_000n, usdcTokenId(), p), "5.0000000 USDC");
  assert.throws(() => parseToken("USDT", p), ValidationError);
});
