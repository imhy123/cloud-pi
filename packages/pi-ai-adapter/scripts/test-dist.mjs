import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";

const packageDir = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(packageDir, "../..");
const temp = mkdtempSync(path.join(tmpdir(), "cloud-pi-pi-ai-adapter-dist-"));
const installed = path.join(temp, "node_modules", "@cloud-pi", "pi-ai-adapter");
try {
  cpSync(path.join(packageDir, "dist"), path.join(installed, "dist"), { recursive: true });
  writeFileSync(
    path.join(installed, "package.json"),
    JSON.stringify({
      name: "@cloud-pi/pi-ai-adapter",
      version: "0.0.1",
      type: "module",
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
    }),
  );
  cpSync(path.join(repoRoot, "node_modules/@earendil-works"), path.join(temp, "node_modules/@earendil-works"), {
    recursive: true,
    dereference: true,
  });
  cpSync(path.join(repoRoot, "packages/catalog/dist"), path.join(temp, "node_modules/@cloud-pi/catalog/dist"), {
    recursive: true,
  });
  cpSync(
    path.join(repoRoot, "packages/catalog/package.json"),
    path.join(temp, "node_modules/@cloud-pi/catalog/package.json"),
  );
  cpSync(path.join(repoRoot, "packages/models/dist"), path.join(temp, "node_modules/@cloud-pi/models/dist"), {
    recursive: true,
  });
  cpSync(
    path.join(repoRoot, "packages/models/package.json"),
    path.join(temp, "node_modules/@cloud-pi/models/package.json"),
  );
  cpSync(path.join(repoRoot, "packages/utils/dist"), path.join(temp, "node_modules/@cloud-pi/utils/dist"), {
    recursive: true,
  });
  cpSync(
    path.join(repoRoot, "packages/utils/package.json"),
    path.join(temp, "node_modules/@cloud-pi/utils/package.json"),
  );
  cpSync(path.join(repoRoot, "packages/common/dist"), path.join(temp, "node_modules/@cloud-pi/common/dist"), {
    recursive: true,
  });
  cpSync(
    path.join(repoRoot, "packages/common/package.json"),
    path.join(temp, "node_modules/@cloud-pi/common/package.json"),
  );
  writeFileSync(path.join(temp, "package.json"), JSON.stringify({ type: "module", private: true }));
  const smoke = `
		import assert from "node:assert/strict";
		import {
			DEFAULT_STREAM_IDLE_TIMEOUT_MS,
			SUPPORTED_EXECUTION_APIS,
			classifyModelError,
		} from "@cloud-pi/pi-ai-adapter";
		assert.equal(DEFAULT_STREAM_IDLE_TIMEOUT_MS, 120_000);
		assert.ok(SUPPORTED_EXECUTION_APIS.includes("openai-completions"));
		assert.equal(classifyModelError("401 Unauthorized").code, "auth");
		console.log("pi-ai-adapter dist smoke ok");
	`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", smoke], { cwd: temp, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`pi-ai-adapter dist smoke failed: ${result.status}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
