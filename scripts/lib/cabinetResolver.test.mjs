import test from "node:test";
import assert from "node:assert/strict";
import { buildResolver, canonicalize } from "./cabinetResolver.mjs";

const cabinets = [
  { id: 59, masterCode: "B-15" },
  { id: 262, masterCode: "W-15-30" },
  { id: 900, masterCode: "W2430" },
  { id: 901, masterCode: "W-2430" },
  { id: 300, masterCode: "BT9", altSku1: "BT-09" },
];
const aliases = [{ aliasCode: "W1536", masterCode: "W-15-30" }];
const { resolve } = buildResolver({ cabinets, aliases });

test("canonicalize strips punctuation", () => {
  assert.equal(canonicalize("w-15-30"), "W1530");
});

test("exact master wins and files nothing", () => {
  const r = resolve("w-15-30");
  assert.equal(r.status, "resolved");
  assert.equal(r.cabinetId, 262);
  assert.equal(r.via, "exact");
  assert.equal(r.aliasToFile, null);
});

test("Preston W-1530 resolves to W-15-30 and is filed as an alias", () => {
  const r = resolve("W-1530");
  assert.equal(r.cabinetId, 262);
  assert.equal(r.via, "canonical");
  assert.equal(r.aliasToFile, "W-1530");
});

test("Madison style W1530 and B15 resolve to the same masters", () => {
  assert.equal(resolve("W1530").cabinetId, 262);
  assert.equal(resolve("B15").cabinetId, 59);
});

test("W1530 never resolves to the base cabinet", () => {
  assert.notEqual(resolve("W-1530").cabinetId, 59);
});

test("existing alias row wins", () => {
  const r = resolve("W1536");
  assert.equal(r.via, "alias");
  assert.equal(r.cabinetId, 262);
  assert.equal(r.aliasToFile, null);
});

test("altSku resolves and is filed as an alias", () => {
  const r = resolve("BT-09");
  assert.equal(r.cabinetId, 300);
  assert.equal(r.via, "altSku");
});

test("two cabinets sharing a key are ambiguous, not guessed", () => {
  const r = resolve("W 24 30");
  assert.equal(r.status, "ambiguous");
  assert.deepEqual(r.candidates.sort(), ["W-2430", "W2430"]);
});

test("unknown code is unresolved", () => {
  assert.equal(resolve("ZZ99").status, "unresolved");
  assert.equal(resolve("").status, "unresolved");
});
