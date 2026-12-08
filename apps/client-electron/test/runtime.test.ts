// cloud-pi-client-electron: new test. Verifies shared ~/.cloud-pi/client paths and local models.yml loading.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ElectronRuntime, electronClientPaths } from "../src/runtime.ts";
import { settingsPath } from "../src/settings.ts";

test("electron shares ~/.cloud-pi/client paths for models.yml and settings", async t => {
  const clientDir = await mkdtemp(join(tmpdir(), "cloud-pi-electron-client-"));
  t.after(() => rm(clientDir, { recursive: true, force: true }));

  const paths = electronClientPaths(clientDir);
  assert.equal(paths.modelsConfig, join(clientDir, "models.yml"));
  assert.equal(paths.modelsCache, join(clientDir, "models.db"));
  assert.equal(paths.clientConfig, join(clientDir, "client.yml"));
  assert.equal(paths.electronConfig, join(clientDir, "client.electron.yml"));
  assert.equal(settingsPath(clientDir), join(clientDir, "client.yml"));

  await writeFile(
    paths.modelsConfig,
    [
      "providers:",
      "  local-openai:",
      "    api: openai-completions",
      "    baseUrl: http://127.0.0.1:1/v1",
      "    apiKey: test-key",
      "    models:",
      "      - id: test-model",
      "        name: Test Model",
    ].join("\n"),
  );

  const runtime = new ElectronRuntime(clientDir);
  t.after(() => runtime.dispose());
  const models = await runtime.loadModels();
  assert.equal(models.length, 1);
  assert.equal(models[0]?.provider, "local-openai");
  assert.equal(models[0]?.id, "test-model");
  const status = runtime.status();
  assert.equal(status.connected, false);
  assert.equal(status.localModels.length, 1);
  assert.equal(status.activeModel?.id, "test-model");

  const state = runtime.getState();
  assert.equal(state.connection, "idle");
  assert.equal(state.models.length, 1);
  assert.equal(state.activeModel?.id, "test-model");

  const observed: string[] = [];
  const unsub = runtime.subscribe(next => observed.push(next.connection));
  await runtime.disconnect();
  unsub();
  assert.deepEqual(observed, ["idle"]);
});
