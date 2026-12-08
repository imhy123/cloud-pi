// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { describe, expect, it } from "vitest";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { createModelsConfigFile } from "../src/models-config";
import { tempModels } from "./helpers/temp";

describe("models config file loading", () => {
  it("treats a missing or empty file as a valid empty config", () => {
    const temp = tempModels();
    const file = createModelsConfigFile(temp.config);
    expect(file.tryLoad().status).toBe("not-found");
    writeFileSync(temp.config, "  \n");
    const empty = createModelsConfigFile(temp.config);
    const result = empty.tryLoad();
    expect(result.status).toBe("ok");
    expect(result.value).toEqual({});
  });

  it("prefers models.yml over models.yaml", () => {
    const temp = tempModels();
    writeFileSync(path.join(temp.dir, "models.yaml"), "providers: {}\n");
    writeFileSync(temp.config, "providers:\n  a:\n    apiKey: yml\n");
    const file = createModelsConfigFile(temp.config);
    expect(file.path()).toBe(temp.config);
    expect(file.load()?.providers?.a?.apiKey).toBe("yml");
  });

  it("falls back to models.yaml and accepts explicit JSONC paths", () => {
    const temp = tempModels();
    const yaml = path.join(temp.dir, "models.yaml");
    writeFileSync(yaml, "providers:\n  yaml-provider:\n    apiKey: yaml\n");
    const fallback = createModelsConfigFile(temp.config);
    expect(fallback.path()).toBe(yaml);
    expect(fallback.load()?.providers?.["yaml-provider"]?.apiKey).toBe("yaml");

    const jsonc = path.join(temp.dir, "models.jsonc");
    writeFileSync(jsonc, '{\n  // comment\n  "providers": { "jsonc": { "apiKey": "jsonc" } },\n}\n');
    const explicit = createModelsConfigFile(jsonc);
    expect(explicit.load()?.providers?.jsonc?.apiKey).toBe("jsonc");
  });

  it("migrates legacy models.json without overwriting YAML or removing the source", () => {
    const temp = tempModels();
    const legacy = path.join(temp.dir, "models.json");
    writeFileSync(legacy, JSON.stringify({ providers: { legacy: { apiKey: "key" } } }, null, 2));
    const file = createModelsConfigFile(temp.config);
    const loaded = file.load();
    expect(loaded?.providers?.legacy?.apiKey).toBe("key");
    expect(existsSync(legacy)).toBe(true);
    expect(existsSync(temp.config)).toBe(true);
    expect(statSync(temp.config).mode & 0o777).toBe(0o600);
    expect(readFileSync(temp.config, "utf8")).toContain("legacy");

    writeFileSync(temp.config, "providers:\n  existing:\n    apiKey: keep\n");
    const other = createModelsConfigFile(path.join(temp.dir, "other.yml"));
    writeFileSync(path.join(temp.dir, "other.json"), JSON.stringify({ providers: { ignored: { apiKey: "x" } } }));
    expect(other.load()?.providers?.existing).toBeUndefined();
    expect(readFileSync(temp.config, "utf8")).toContain("keep");
  });

  it("keeps a valid file untouched and reports syntax errors without throwing", () => {
    const temp = tempModels();
    const original = "# kept comment\nproviders:\n  a:\n    apiKey: KEY\n";
    writeFileSync(temp.config, original);
    chmodSync(temp.config, 0o644);
    const file = createModelsConfigFile(temp.config);
    expect(file.load()?.providers?.a?.apiKey).toBe("KEY");
    expect(readFileSync(temp.config, "utf8")).toBe(original);
    expect(statSync(temp.config).mode & 0o777).toBe(0o644);

    writeFileSync(temp.config, "providers: [unclosed\n");
    const broken = createModelsConfigFile(temp.config);
    const result = broken.tryLoad();
    expect(result.status).toBe("error");
    expect((result as { error?: Error }).error?.message).toContain("models");
  });

  it("caches loads until invalidated", () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  a:\n    apiKey: one\n");
    const file = createModelsConfigFile(temp.config);
    expect(file.load()?.providers?.a?.apiKey).toBe("one");
    writeFileSync(temp.config, "providers:\n  a:\n    apiKey: two\n");
    expect(file.load()?.providers?.a?.apiKey).toBe("one");
    file.invalidate();
    expect(file.load()?.providers?.a?.apiKey).toBe("two");
  });
});
