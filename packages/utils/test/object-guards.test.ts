// cloud-pi: new test. Verifies runtime guards, numeric helpers, object merging, equality, and deep freezing.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampInt,
  deepFreeze,
  deepMergeRecord,
  isJsonEqual,
  isNonEmptyString,
  isPlainObject,
  isRecord,
  nonNegInt,
  nonNegNum,
} from "../src/index.ts";

test("isRecord, isPlainObject, and isNonEmptyString classify values accurately", () => {
  assert.equal(isRecord({ a: 1 }), true);
  assert.equal(isRecord(Object.create(null)), true);
  assert.equal(isRecord([1, 2]), false);
  assert.equal(isRecord(null), false);

  assert.equal(isPlainObject({ a: 1 }), true);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject(new Date()), false);
  assert.equal(isPlainObject([1]), false);

  assert.equal(isNonEmptyString("ok"), true);
  assert.equal(isNonEmptyString("  hi "), true);
  assert.equal(isNonEmptyString("   "), false);
  assert.equal(isNonEmptyString(123), false);
});

test("numeric helpers normalize integers and bounded numbers safely", () => {
  assert.equal(nonNegInt(4.9), 4);
  assert.equal(nonNegInt(-1), 0);
  assert.equal(nonNegInt(Number.NaN), 0);
  assert.equal(nonNegInt("4"), 0);

  assert.equal(nonNegNum(0.25), 0.25);
  assert.equal(nonNegNum(-0.1), undefined);
  assert.equal(nonNegNum(Number.POSITIVE_INFINITY), undefined);

  assert.equal(clampInt(12, 50, 1000, 250), 50);
  assert.equal(clampInt(5000, 50, 1000, 250), 1000);
  assert.equal(clampInt(199.8, 50, 1000, 250), 199);
  assert.equal(clampInt("bad", 50, 1000, 250), 250);
});

test("deepMergeRecord merges plain objects and ignores unsafe keys", () => {
  const payload = JSON.parse('{"__proto__":{"polluted":true},"nested":{"b":2},"list":[9]}');
  const merged = deepMergeRecord({ nested: { a: 1, b: 0 }, list: [1, 2], skip: undefined }, payload);
  assert.deepEqual(merged, { nested: { a: 1, b: 2 }, list: [9] });
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
});

test("isJsonEqual compares nested structures and deepFreeze prevents mutation", () => {
  assert.equal(isJsonEqual({ a: 1, b: [true, { c: "x" }], opt: undefined }, { b: [true, { c: "x" }], a: 1 }), true);
  assert.equal(isJsonEqual({ a: 1, b: [1] }, { a: 1, b: [2] }), false);
  assert.equal(isJsonEqual({ a: 1 }, { a: 1, b: 2 }), false);

  const frozen = deepFreeze({ nested: [{ count: 1 }] });
  assert.equal(Object.isFrozen(frozen), true);
  assert.equal(Object.isFrozen(frozen.nested), true);
  assert.equal(Object.isFrozen(frozen.nested[0]), true);
});
