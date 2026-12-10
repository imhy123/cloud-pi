// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { ModelsRegistry } from "../src/registry";
import { tempModels } from "./helpers/temp";

describe("registry lifecycle", () => {
  it("does not read config, create directories, or touch the network on import", () => {
    const temp = tempModels();
    const home = path.join(temp.dir, "home");
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", 'await import("@cloud-pi/models")'], {
      cwd: path.resolve(import.meta.dirname, "../../.."),
      env: { ...process.env, HOME: home, XDG_DATA_HOME: path.join(home, "data") },
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(existsSync(path.join(home, ".cloud-pi"))).toBe(false);
  });

  it("does not create a cache database or config file on a missing-config load", async () => {
    const temp = tempModels();
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    expect(existsSync(temp.config)).toBe(false);
    expect(existsSync(temp.cache)).toBe(false);
  });

  it("does not call fetch during offline load", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  opencode-go:\n    apiKey: KEY\n");
    let called = false;
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async () => {
        called = true;
        return new Response(null, { status: 500 });
      },
    });
    await registry.load();
    expect(called).toBe(false);
  });

  it("removes deleted provider definitions on reload", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  gateway:
    baseUrl: http://127.0.0.1:1/v1
    api: openai-completions
    auth: none
    models:
      - id: m
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    expect(registry.getModel("gateway", "m")).toBeDefined();
    writeFileSync(temp.config, "providers: {}\n");
    const snapshot = await registry.reload();
    expect(registry.getModel("gateway", "m")).toBeUndefined();
    expect(snapshot.providers.some(provider => provider.provider === "gateway")).toBe(false);
  });

  it("stops applying results and rejects new work after dispose", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  gateway:
    baseUrl: http://127.0.0.1:1/v1
    api: openai-completions
    auth: none
    discovery:
      type: openai-models-list
      timeoutMs: 5000
`,
    );
    let aborted = false;
    let started!: () => void;
    const fetchStarted = new Promise<void>(resolve => {
      started = resolve;
    });
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async (_input, init) => {
        started();
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      },
    });
    await registry.load();
    const pending = registry.refreshProvider("gateway");
    await fetchStarted;
    registry.dispose();
    await pending.catch(() => {});
    expect(aborted).toBe(true);
    await expect(registry.load()).rejects.toThrow(/disposed/);
  });
});
