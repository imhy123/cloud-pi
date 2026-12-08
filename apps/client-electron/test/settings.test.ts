// cloud-pi-client-electron: new test. Settings validation and atomic persistence.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { baseClientConfigPath, typeClientConfigPath } from "@cloud-pi/utils/node";
import { writeFile } from "node:fs/promises";
import { DEFAULT_SETTINGS, readSettings, sanitizeSettings, settingsPath, writeSettings } from "../src/settings.ts";

test("settings validate every field independently", () => {
  const settings = sanitizeSettings({
    serverUrl: "https://example.test",
    theme: "purple",
    updateChannel: "beta",
    locale: "zh-CN",
    windowBounds: { width: 100, height: 200, maximized: true },
  });
  assert.equal(settings.serverUrl, "https://example.test");
  assert.equal(settings.theme, DEFAULT_SETTINGS.theme);
  assert.equal(settings.updateChannel, "beta");
  assert.equal(settings.locale, "zh-CN");
  assert.equal(settings.windowBounds.width, 640);
  assert.equal(settings.windowBounds.height, 480);
  assert.equal(settings.windowBounds.maximized, true);
});

test("settings round-trip through client.yml with client.electron.yml overrides", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-desktop-settings-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = settingsPath(directory);
  assert.equal(file, baseClientConfigPath(directory));

  const first = await writeSettings(file, DEFAULT_SETTINGS, {
    serverUrl: "http://server:10240",
    token: "secret",
    locale: "zh-CN",
  });
  assert.equal(first.token, "secret");
  const second = await writeSettings(file, first, { theme: "dark" });
  assert.equal(second.serverUrl, "http://server:10240");
  assert.equal(second.theme, "dark");

  const reloaded = await readSettings(file);
  assert.equal(reloaded.theme, "dark");
  assert.equal(reloaded.token, "secret");
  assert.equal(reloaded.locale, "zh-CN");

  await writeFile(typeClientConfigPath("electron", directory), "electron:\n  theme: light\ncommon:\n  language: en\n");
  const overridden = await readSettings(file);
  assert.equal(overridden.theme, "light");
  assert.equal(overridden.locale, "en");
  assert.match(await readFile(file, "utf8"), /serverUrl: http:\/\/server:10240/);
  assert.equal(
    await readSettings(join(directory, "missing", "client.yml")).then(value => value.theme),
    DEFAULT_SETTINGS.theme,
  );
});
