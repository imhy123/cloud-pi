// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import {
  clearConfigValueCache,
  createConfigHeaderResolver,
  invalidateCommandConfig,
  resolveConfigValue,
  runShellCommand,
} from "../src/resolve-config-value";
import { ModelsRegistry } from "../src/registry";
import { tempModels } from "./helpers/temp";

const KEYS = ["MODELS_TEST_ENV", "models_test_env"] as const;
afterEach(() => {
  clearConfigValueCache();
  for (const key of KEYS) delete process.env[key];
});

describe("config value resolution", () => {
  it("prefers an exact-case environment value over a literal", async () => {
    process.env.MODELS_TEST_ENV = "from-env";
    process.env.models_test_env = "lower";
    expect(await resolveConfigValue("MODELS_TEST_ENV")).toBe("from-env");
    expect(await resolveConfigValue("models_test_env")).toBe("lower");
    expect(await resolveConfigValue("literal-value")).toBe("literal-value");
    delete process.env.MODELS_TEST_ENV;
    expect(await resolveConfigValue("MODELS_TEST_ENV")).toBe("MODELS_TEST_ENV");
  });

  it("defers !command values until explicitly resolved and caches the result", async () => {
    const temp = tempModels();
    const marker = path.join(temp.dir, "marker");
    const command = `!printf "$(touch ${marker})secret"`;
    expect(await resolveConfigValue(command)).toBe("secret");
    expect(existsSync(marker)).toBe(true);
    const first = await resolveConfigValue(command);
    expect(first).toBe("secret");
    expect(await runShellCommand("printf trimmed", 1_000)).toBe("trimmed");
    expect(await runShellCommand("exit 3", 1_000)).toBeUndefined();
    expect(await runShellCommand("sleep 5", 20)).toBeUndefined();
  });

  it("does not execute commands on load or snapshot", async () => {
    const temp = tempModels();
    const marker = path.join(temp.dir, "lazy-marker");
    writeFileSync(
      temp.config,
      `providers:
  opencode-go:
    apiKey: '!printf "$(touch ${marker})key"'
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    const snapshot = await registry.load();
    expect(existsSync(marker)).toBe(false);
    expect(JSON.stringify(snapshot)).not.toContain(marker);
    const model = registry.getModel("opencode-go", "kimi-k2.7-code")!;
    const auth = await registry.resolveRequestAuth(model);
    expect(auth.apiKey).toBe("key");
    expect(existsSync(marker)).toBe(true);
  });

  it("invalidates cached command results", async () => {
    const temp = tempModels();
    const file = temp.write("value.txt", "one");
    const command = `!cat ${file}`;
    expect(await resolveConfigValue(command)).toBe("one");
    writeFileSync(file, "two");
    expect(await resolveConfigValue(command)).toBe("one");
    invalidateCommandConfig(command);
    expect(await resolveConfigValue(command)).toBe("two");
  });

  it("resolves headers lazily and derives Authorization from authHeader", async () => {
    const resolver = createConfigHeaderResolver([{ A: "one", B: "two" }], {
      authHeader: true,
      apiKeyConfig: "HEADER_KEY",
    });
    expect(resolver).toBeDefined();
    expect(await resolver!()).toEqual({ A: "one", B: "two", Authorization: "Bearer HEADER_KEY" });
    const empty = createConfigHeaderResolver([{ B: "" }]);
    expect(await empty!()).toBeUndefined();
  });
});
