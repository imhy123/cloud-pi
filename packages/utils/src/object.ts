// cloud-pi: new file. Platform-neutral object merge, deep equality, and deep freeze helpers.
import { isPlainObject } from "./guards.ts";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Recursively merge plain objects while skipping unsafe prototype keys and `undefined` values. */
export function deepMergeRecord(
  base: Readonly<Record<string, unknown>>,
  override: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    if (UNSAFE_KEYS.has(key) || value === undefined) continue;
    result[key] = value;
  }
  for (const [key, value] of Object.entries(override)) {
    if (UNSAFE_KEYS.has(key) || value === undefined) continue;
    const existing = result[key];
    result[key] = isPlainObject(existing) && isPlainObject(value) ? deepMergeRecord(existing, value) : value;
  }
  return result;
}

/** Pure JS deep equality for JSON-shaped structures (browser and Node compatible). */
export function isJsonEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let i = 0; i < left.length; i++) {
      if (!isJsonEqual(left[i], right[i])) return false;
    }
    return true;
  }
  const leftKeys = Object.keys(left).filter(key => (left as Record<string, unknown>)[key] !== undefined);
  const rightKeys = Object.keys(right).filter(key => (right as Record<string, unknown>)[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key)) return false;
    if (!isJsonEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])) {
      return false;
    }
  }
  return true;
}

/** Recursively freeze a JSON snapshot object in place (returns the same reference). */
export function deepFreeze<T>(value: T): Readonly<T> {
  if (value === null || typeof value !== "object") return value;
  if (!Object.isFrozen(value)) Object.freeze(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const prop of Object.values(value as Record<string, unknown>)) {
      deepFreeze(prop);
    }
  }
  return value;
}
