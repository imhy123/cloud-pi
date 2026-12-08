// cloud-pi-web-ui: new test. Observable snapshot store and shallow selector equality.
import { describe, expect, it } from "vitest";
import { createSnapshotStore, shallowEqual } from "../src/store/index.ts";

describe("snapshot store", () => {
  it("notifies subscribers once per update and preserves replaced roots", () => {
    const store = createSnapshotStore({ count: 0, values: [1] });
    let notifications = 0;
    const off = store.subscribe(() => {
      notifications++;
    });
    store.update(draft => {
      draft.count++;
      draft.values.push(2);
    });
    expect(store.getSnapshot()).toEqual({ count: 1, values: [1, 2] });
    expect(notifications).toBe(1);
    store.set({ count: 2, values: [] });
    expect(store.getSnapshot()).toEqual({ count: 2, values: [] });
    expect(notifications).toBe(2);
    off();
  });

  it("compares maps and sets by members instead of identity", () => {
    expect(shallowEqual(new Map([["a", 1]]), new Map([["a", 1]]))).toBe(true);
    expect(shallowEqual(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(shallowEqual({ a: 1 }, { a: 1 })).toBe(true);
    expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false);
  });
});
