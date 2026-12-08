// cloud-pi: new test. Verifies file-locked client.yml + client.<type>.yml merging, concurrency, and clientId init.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  baseClientConfigPath,
  formatClientInstanceId,
  loadMergedClientConfig,
  loadOrCreateClientId,
  typeClientConfigPath,
  updateClientConfigPatch,
} from "@cloud-pi/utils/node";

test("concurrent loadOrCreateClientId calls converge on one UUID in client.yml", async t => {
  const dir = await mkdtemp(join(tmpdir(), "cloud-pi-client-cfg-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const ids = await Promise.all(Array.from({ length: 16 }, () => loadOrCreateClientId(dir)));
  assert.equal(new Set(ids).size, 1);
  const merged = await loadMergedClientConfig(dir);
  assert.equal((merged.common as { clientId?: string }).clientId, ids[0]);
  assert.equal(formatClientInstanceId(ids[0]!, "tui", 42), `${ids[0]}.tui.42`);
});

test("client.<type>.yml overrides same-path entries from client.yml and routes patches cleanly", async t => {
  const dir = await mkdtemp(join(tmpdir(), "cloud-pi-client-override-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await writeFile(
    baseClientConfigPath(dir),
    [
      "# shared client config",
      "common:",
      "  clientId: shared-id-1",
      "  language: en",
      "  serverUrl: http://127.0.0.1:10240",
      "tui:",
      "  theme:",
      "    dark: dark",
      "electron:",
      "  theme: system",
      "",
    ].join("\n"),
  );
  await writeFile(
    typeClientConfigPath("tui", dir),
    ["common:", "  language: zh-CN", "tui:", "  theme:", "    dark: custom-tui-dark", ""].join("\n"),
  );

  const tuiMerged = await loadMergedClientConfig(dir, "tui");
  assert.equal((tuiMerged.common as { clientId?: string }).clientId, "shared-id-1");
  assert.equal((tuiMerged.common as { language?: string }).language, "zh-CN");
  assert.equal((tuiMerged.tui as { theme?: { dark?: string } }).theme?.dark, "custom-tui-dark");

  const electronMerged = await loadMergedClientConfig(dir, "electron");
  assert.equal((electronMerged.common as { language?: string }).language, "en");
  assert.equal((electronMerged.electron as { theme?: string }).theme, "system");

  // Concurrent updates from TUI (writing overridden tui.theme.dark + shared tui.theme.light)
  // and Electron (writing electron.theme + common.serverUrl) must preserve both updates and comments.
  await Promise.all([
    updateClientConfigPatch(dir, "tui", [
      [["tui", "theme", "dark"], "midnight"],
      [["tui", "theme", "light"], "daylight"],
    ]),
    updateClientConfigPatch(dir, "electron", [
      [["electron", "theme"], "dark"],
      [["common", "serverUrl"], "https://cloud.example:10240"],
    ]),
  ]);

  const nextTui = await loadMergedClientConfig(dir, "tui");
  const nextElectron = await loadMergedClientConfig(dir, "electron");
  assert.equal((nextTui.tui as { theme?: { dark?: string; light?: string } }).theme?.dark, "midnight");
  assert.equal((nextTui.tui as { theme?: { light?: string } }).theme?.light, "daylight");
  assert.equal((nextElectron.electron as { theme?: string }).theme, "dark");
  assert.equal((nextElectron.common as { serverUrl?: string }).serverUrl, "https://cloud.example:10240");

  const baseRaw = await readFile(baseClientConfigPath(dir), "utf8");
  assert.match(baseRaw, /# shared client config/);
  assert.match(baseRaw, /serverUrl: https:\/\/cloud\.example:10240/);
  const tuiOverrideRaw = await readFile(typeClientConfigPath("tui", dir), "utf8");
  assert.match(tuiOverrideRaw, /dark: midnight/);
  assert.doesNotMatch(tuiOverrideRaw, /daylight/);
});
