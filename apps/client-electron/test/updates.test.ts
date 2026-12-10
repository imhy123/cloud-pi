// cloud-pi-client-electron: new test. Brand feed and persisted channel resolution.
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveBrandConfig } from "@cloud-pi/common";
import { DEFAULT_SETTINGS } from "../src/settings.ts";
import { configureUpdater, resolveUpdate } from "../src/updates.ts";

test("brand update feed overrides the persisted channel and configures the updater", () => {
  const brand = resolveBrandConfig({ updateFeed: { url: "https://updates.example.test", channel: "beta" } });
  const resolution = resolveUpdate({ ...DEFAULT_SETTINGS, updateChannel: "alpha" }, brand);
  assert.equal(resolution.channel, "beta");
  assert.equal(resolution.feedUrl, "https://updates.example.test");
  const calls: string[] = [];
  const adapter = {
    channel: null as string | null,
    setFeedURL(options: { provider: "generic"; url: string }) {
      calls.push(`${options.provider}:${options.url}`);
    },
    async checkForUpdates() {
      return null;
    },
    quitAndInstall() {},
  };
  configureUpdater(adapter, resolution);
  assert.equal(adapter.channel, "beta");
  assert.deepEqual(calls, ["generic:https://updates.example.test"]);
});
