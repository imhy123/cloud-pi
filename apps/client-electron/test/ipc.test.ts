// cloud-pi-client-electron: new test. Only the main cloud-pi app frame passes desktop IPC validation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertTrustedSender, isTrustedSender } from "../src/ipc.ts";

test("desktop IPC rejects subframes and foreign origins", () => {
	assert.equal(isTrustedSender({ url: "cloud-pi://app/", isMainFrame: true }), true);
	assert.equal(isTrustedSender({ url: "cloud-pi://app/settings", isMainFrame: true }), true);
	assert.equal(isTrustedSender({ url: "cloud-pi://app/", isMainFrame: false }), false);
	assert.equal(isTrustedSender({ url: "https://example.test/", isMainFrame: true }), false);
	assert.throws(() => assertTrustedSender(undefined), /untrusted/);
});
