// cloud-pi-client-electron: new test. Settings validation and atomic persistence.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULT_SETTINGS, readSettings, sanitizeSettings, settingsPath, writeSettings } from "../src/settings.ts";

test("settings validate every field independently", () => {
	const settings = sanitizeSettings({ serverUrl: "https://example.test", theme: "purple", updateChannel: "beta", locale: "zh-CN", windowBounds: { width: 100, height: 200, maximized: true } });
	assert.equal(settings.serverUrl, "https://example.test");
	assert.equal(settings.theme, DEFAULT_SETTINGS.theme);
	assert.equal(settings.updateChannel, "beta");
	assert.equal(settings.locale, "zh-CN");
	assert.equal(settings.windowBounds.width, 640);
	assert.equal(settings.windowBounds.height, 480);
	assert.equal(settings.windowBounds.maximized, true);
});

test("settings round-trip through the userData file with a merged patch", async t => {
	const directory = await mkdtemp(join(tmpdir(), "cloud-pi-desktop-settings-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	const file = settingsPath(directory);
	const first = writeSettings(file, DEFAULT_SETTINGS, { serverUrl: "http://server:10240", token: "secret" });
	assert.equal(first.token, "secret");
	const second = writeSettings(file, first, { theme: "dark" });
	assert.equal(second.serverUrl, "http://server:10240");
	assert.equal(second.theme, "dark");
	const parsed = JSON.parse(await readFile(file, "utf8")) as { theme: string; token: string };
	assert.equal(parsed.theme, "dark");
	assert.equal(parsed.token, "secret");
	assert.equal(await readSettings(join(directory, "missing.json")).then(value => value.theme), DEFAULT_SETTINGS.theme);
});
