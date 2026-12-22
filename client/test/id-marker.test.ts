import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalRepo, bondIdToBytes, deriveBondId, formatMarker, newNonce, parseMarker, validateBondId, validateLogin, validateNonce, validateRepo } from "../src/index.js";

const VECTOR = { repo: "acme/widgets", login: "Octocat", nonce: "00112233445566778899aabbccddeeff" };
// sha256("submission-bond/v1|acme/widgets|octocat|00112233445566778899aabbccddeeff"), computed with `node:crypto` independently of src/.
const EXPECTED = "d8d98516a94874af5a21a10d750b28ff6bac351c2552fbc992bd1c4bc49b57e0";

test("bond id reproduces the SPEC test vector", () => {
  assert.equal(deriveBondId(VECTOR.repo, VECTOR.login, VECTOR.nonce), EXPECTED);
});

test("bond id lowercases repo and login but binds to the login", () => {
  assert.equal(deriveBondId("ACME/Widgets", "OCTOCAT", VECTOR.nonce), EXPECTED);
  assert.notEqual(deriveBondId(VECTOR.repo, "someone-else", VECTOR.nonce), EXPECTED);
  assert.notEqual(deriveBondId("acme/other", VECTOR.login, VECTOR.nonce), EXPECTED);
});

test("bond id is 32 bytes / 64 lowercase hex", () => {
  assert.match(EXPECTED, /^[0-9a-f]{64}$/);
  assert.equal(bondIdToBytes(EXPECTED).length, 32);
});

test("newNonce is 32 lowercase hex chars and unique", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const n = newNonce();
    assert.match(n, /^[0-9a-f]{32}$/);
    seen.add(n);
  }
  assert.equal(seen.size, 200);
});

test("validation rejects malformed input", () => {
  assert.throws(() => validateNonce("xyz"), /32 hexadecimal/);
  assert.throws(() => validateNonce("0011223344556677889900aabbccddeeff00"), /32 hexadecimal/);
  assert.equal(validateNonce("00112233445566778899AABBCCDDEEFF"), VECTOR.nonce);
  assert.throws(() => validateRepo("noslash"), /owner\/name/);
  assert.throws(() => validateRepo("a/b/c"), /owner\/name/);
  assert.throws(() => validateRepo("Acme/widgets"), /lowercase/);
  assert.throws(() => validateRepo("/ab"), /owner\/name/);
  assert.throws(() => validateRepo("ab/"), /owner\/name/);
  assert.equal(canonicalRepo(" Acme/Widgets "), "acme/widgets");
  assert.equal(validateRepo("o/" + "x".repeat(126)).length, 128);
  assert.throws(() => validateRepo("o/" + "x".repeat(127)), /owner\/name/);
  assert.throws(() => validateRepo("owner/na me"), /owner\/name/);
  assert.equal(validateRepo("acme/widgets.js_x-1"), "acme/widgets.js_x-1");
  assert.throws(() => validateLogin("-bad"), /Invalid GitHub login/);
  assert.throws(() => validateLogin("has space"), /Invalid GitHub login/);
  assert.throws(() => validateLogin(""), /Invalid GitHub login/);
  assert.equal(validateLogin("dependabot[bot]"), "dependabot[bot]");
  assert.equal(validateLogin("mona-cat_octo"), "mona-cat_octo", "Enterprise Managed Users have an underscore");
  assert.throws(() => validateBondId("abc"), /64 hexadecimal/);
  assert.throws(() => deriveBondId("bad", "x", VECTOR.nonce), /owner\/name/);
});

test("marker formats the exact line", () => {
  assert.equal(formatMarker(VECTOR.nonce), `Bond-Nonce: ${VECTOR.nonce}`);
  assert.throws(() => formatMarker("short"), /32 hexadecimal/);
});

test("marker parsing follows SPEC section 4", () => {
  const n = VECTOR.nonce;
  assert.equal(parseMarker(`Bond-Nonce: ${n}`), n);
  assert.equal(parseMarker(`Fixes a bug.\n\n  bond-nonce:   ${n}   \nThanks`), n);
  assert.equal(parseMarker(`BOND-NONCE: ${n.toUpperCase()}`), n);
  assert.equal(parseMarker(`line one\r\nBond-Nonce: ${n}\r\nline`), n);
  assert.equal(parseMarker(`Bond-Nonce: ${n}\nBond-Nonce: ${"f".repeat(32)}`), n, "first match wins");
});

test("marker parsing rejects non-markers", () => {
  const n = VECTOR.nonce;
  assert.equal(parseMarker(""), null);
  assert.equal(parseMarker(`see Bond-Nonce: ${n}`), null, "must start the line");
  assert.equal(parseMarker(`Bond-Nonce: ${n} trailing`), null);
  assert.equal(parseMarker(`Bond-Nonce: ${n.slice(1)}`), null, "too short");
  assert.equal(parseMarker(`Bond-Nonce: ${n}0`), null, "too long");
  assert.equal(parseMarker(`Bond-Nonce: ${"g".repeat(32)}`), null);
});

test("marker round trip", () => {
  const n = newNonce();
  assert.equal(parseMarker(`intro\n${formatMarker(n)}\n`), n);
});
