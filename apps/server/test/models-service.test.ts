// cloud-pi: new file. Tests server-owned models.yml loading, sanitized summaries, lazy auth, and MutableModels registration.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { installClientProvider } from "../src/agent/client-provider.ts";
import { installServerProviders } from "../src/models/providers.ts";
import { ServerModelsService, serverModelsPaths } from "../src/models/service.ts";

test("serverModelsPaths isolates server models.yml under agentDir", () => {
  const paths = serverModelsPaths("/tmp/cloud-pi-agent-example");
  assert.equal(paths.config, join("/tmp/cloud-pi-agent-example", "models.yml"));
  assert.equal(paths.cache, join("/tmp/cloud-pi-agent-example", "models.db"));
});

test("missing server models.yml is valid, produces no diagnostics, and creates no cache db", async t => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-pi-server-models-empty-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const service = new ServerModelsService({ agentDir: dir });
  t.after(() => service.dispose());
  await service.load();
  assert.equal(service.error, undefined);
  assert.equal(service.selected, undefined);
  assert.deepEqual(service.configured, []);
  assert.deepEqual(service.diagnostics, []);
  assert.equal(existsSync(join(dir, "models.db")), false);
  assert.deepEqual(service.summary(), {
    configuredProviders: 0,
    configuredModels: 0,
    diagnostics: [],
  });
});

test("invalid server models.yml does not throw and produces a sanitized summary", async t => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-pi-server-models-invalid-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "models.yml"), "providers: [\n");
  const service = new ServerModelsService({ agentDir: dir });
  t.after(() => service.dispose());
  await service.load();
  assert.equal(service.error, undefined);
  assert.equal(service.selected, undefined);
  assert.ok(service.diagnostics.length > 0);
  const summary = service.summary();
  assert.equal(summary.configuredProviders, 0);
  assert.ok(summary.diagnostics.some(item => item.code === "config.validation"));
});

test("server models.yml registers providers lazily without colliding with cloud-pi-client", async t => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-pi-server-models-valid-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marker = join(dir, "command-ran");
  writeFileSync(
    join(dir, "models.yml"),
    [
      "providers:",
      "  fixture:",
      "    baseUrl: http://127.0.0.1:11434/v1",
      "    api: openai-completions",
      `    apiKey: "!touch ${marker}"`,
      "    models:",
      "      - id: server-chat",
      "        name: Server Chat",
      "        api: openai-completions",
      "        contextWindow: 32768",
      "        maxTokens: 4096",
    ].join("\n"),
  );
  const service = new ServerModelsService({ agentDir: dir });
  t.after(() => service.dispose());
  await service.load();
  assert.equal(service.error, undefined);
  assert.equal(service.selected?.provider, "fixture");
  assert.equal(service.selected?.id, "server-chat");
  assert.equal(existsSync(marker), false);

  const models = createModels();
  const installed = installServerProviders(models, service.registry, service.configured);
  assert.deepEqual(installed.installedProviders, ["fixture"]);
  assert.deepEqual(installed.skippedModels, []);
  assert.equal(existsSync(marker), false);

  // Client attachment proxy uses per-conversation provider ID ("cloud-pi-client:conv:<id>") and remains distinct.
  const clientRef = installClientProvider(
    models,
    1,
    "client-1",
    {
      provider: "fixture",
      id: "server-chat",
      name: "Client Chat",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:11434/v1",
      input: ["text"],
      contextWindow: 32768,
      maxTokens: 4096,
      reasoning: false,
    },
    {
      requestModel() {
        throw new Error("not called in unit test");
      },
    },
  );
  assert.equal(clientRef.provider, "cloud-pi-client:conv:1");
  assert.ok(models.getModel("fixture", "server-chat"));
  assert.ok(models.getModel("cloud-pi-client:conv:1", clientRef.modelId));
});

test("installServerProviders skips models with unsupported APIs without failing valid ones", async t => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-pi-server-models-skip-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "models.yml"),
    [
      "providers:",
      "  fixture:",
      "    baseUrl: http://127.0.0.1:11434/v1",
      "    api: openai-completions",
      "    apiKey: TEST_KEY",
      "    models:",
      "      - id: good-model",
      "        name: Good Model",
      "        api: openai-completions",
      "      - id: bedrock-model",
      "        name: Bedrock Model",
      "        api: bedrock-converse-stream",
    ].join("\n"),
  );
  const service = new ServerModelsService({ agentDir: dir });
  t.after(() => service.dispose());
  await service.load();
  const models = createModels();
  const installed = installServerProviders(models, service.registry, service.configured);
  assert.deepEqual(installed.installedProviders, ["fixture"]);
  assert.equal(installed.skippedModels.length, 1);
  assert.equal(installed.skippedModels[0]?.id, "bedrock-model");
});
