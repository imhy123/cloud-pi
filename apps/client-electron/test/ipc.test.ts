// cloud-pi-client-electron: new test. Only the main cloud-pi app frame passes desktop IPC validation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAppUrl } from "../src/constants.ts";
import { assertTrustedSender, isTrustedSender } from "../src/ipc.ts";

test("isAppUrl matches cloud-pi://app and rejects lookalike or foreign origins", () => {
  assert.equal(isAppUrl("cloud-pi://app/"), true);
  assert.equal(isAppUrl("cloud-pi://app/assets/index.js"), true);
  assert.equal(isAppUrl("cloud-pi://app.evil.test/"), false);
  assert.equal(isAppUrl("cloud-pi://other/"), false);
  assert.equal(isAppUrl("cloud-pi://app:8080/"), false);
  assert.equal(isAppUrl("https://app/"), false);
  assert.equal(isAppUrl("not-a-url"), false);
});

test("desktop IPC rejects subframes and foreign origins", () => {
  assert.equal(isTrustedSender({ url: "cloud-pi://app/", isMainFrame: true }), true);
  assert.equal(isTrustedSender({ url: "cloud-pi://app/settings", isMainFrame: true }), true);
  assert.equal(isTrustedSender({ url: "cloud-pi://app/", isMainFrame: false }), false);
  assert.equal(isTrustedSender({ url: "cloud-pi://app.evil.test/", isMainFrame: true }), false);
  assert.equal(isTrustedSender({ url: "cloud-pi://other/", isMainFrame: true }), false);
  assert.equal(isTrustedSender({ url: "https://example.test/", isMainFrame: true }), false);
  assert.throws(() => assertTrustedSender(undefined), /untrusted/);
});
