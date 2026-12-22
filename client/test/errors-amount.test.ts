import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AmountCapError, CONTRACT_ERRORS, ContractError, RpcError, ValidationError, enforceCap, extractContractCode, formatAmount,
  parseAmount, parseDuration, resolveCap, toBondError, txExplorerUrl, contractExplorerUrl,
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

test("spending cap defaults to 3x the minimum and honours BOND_MAX_AMOUNT", () => {
  const min = parseAmount("10");
  assert.equal(resolveCap(undefined, min), parseAmount("30"));
  assert.equal(resolveCap("", min), parseAmount("30"));
  assert.equal(resolveCap("12.5", min), parseAmount("12.5"));
  assert.throws(() => resolveCap("lots", min), /refusing to spend/);
  enforceCap(parseAmount("30"), parseAmount("30"));
  assert.throws(() => enforceCap(parseAmount("30.0000001"), parseAmount("30")), AmountCapError);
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
