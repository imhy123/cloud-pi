import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";

const packageDir = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(packageDir, "../..");
const temp = mkdtempSync(path.join(tmpdir(), "cloud-pi-models-dist-"));
const modules = path.join(temp, "node_modules");

function copyPackage(source, name) {
  const target = path.join(modules, name);
  cpSync(path.join(source, "dist"), path.join(target, "dist"), { recursive: true });
  const pkg = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"));
  writeFileSync(
    path.join(target, "package.json"),
    JSON.stringify({ name, version: pkg.version, type: "module", exports: pkg.exports }),
  );
}

const copiedDependencies = new Set();

function copyDependency(name) {
  if (copiedDependencies.has(name)) return;
  copiedDependencies.add(name);
  const source = path.join(repoRoot, "node_modules", name);
  const target = path.join(modules, name);
  cpSync(source, target, { recursive: true, dereference: true });
  const pkg = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    copyDependency(dep);
  }
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );
}

try {
  copyPackage(packageDir, "@cloud-pi/models");
  copyPackage(path.join(repoRoot, "packages/common"), "@cloud-pi/common");
  copyPackage(path.join(repoRoot, "packages/utils"), "@cloud-pi/utils");
  copyPackage(path.join(repoRoot, "packages/catalog"), "@cloud-pi/catalog");
  copyPackage(path.join(repoRoot, "packages/vendor/omp/pi-utils"), "@oh-my-pi/pi-utils");
  copyDependency("yaml");
  copyDependency("jsonc-parser");
  copyDependency("http-proxy-agent");
  copyDependency("https-proxy-agent");
  copyDependency("socks-proxy-agent");
  writeFileSync(path.join(temp, "package.json"), JSON.stringify({ type: "module", private: true }));

  for (const file of walk(path.join(modules, "@cloud-pi/models", "dist"))) {
    if (!file.endsWith(".js") && !file.endsWith(".d.ts")) continue;
    const text = readFileSync(file, "utf8");
    const stripped = text.replaceAll("@oh-my-pi/pi-utils/logger", "");
    if (stripped.includes("@oh-my-pi/") || text.includes("packages/models/src") || text.includes("bun:")) {
      throw new Error(`${file}: installed output references private sources or Bun`);
    }
  }

  const smoke = `
		import assert from "node:assert/strict";
		import { mkdtempSync, writeFileSync } from "node:fs";
		import { tmpdir } from "node:os";
		import { join } from "node:path";
		import { ModelsRegistry } from "@cloud-pi/models";

		const dir = mkdtempSync(join(tmpdir(), "models-smoke-"));
		const config = join(dir, "models.yml");
		writeFileSync(config, "providers:\\n  opencode-go:\\n    apiKey: SMOKE_KEY\\n");
		const calls = [];
		const registry = new ModelsRegistry({
			configPath: config,
			cachePath: join(dir, "models.db"),
			fetch: async (input, init) => {
				const url = String(input);
				if (url.startsWith("https://opencode.ai/") && url.includes("/models")) {
					calls.push(new Headers(init?.headers).get("Authorization"));
					return Response.json({ data: [{ id: "muse-spark-1.2-contributor", name: "Muse" }] });
				}
				return new Response(null, { status: 404 });
			},
		});
		const snapshot = await registry.load();
		assert.ok(snapshot.providers.some(provider => provider.provider === "opencode-go"));
		await registry.refreshProvider("opencode-go");
		assert.ok(calls.includes("Bearer SMOKE_KEY"));
		assert.equal(registry.getModel("opencode-go", "muse-spark-1.2-contributor")?.api, "openai-responses");
		console.log("models dist smoke ok");
	`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", smoke], { cwd: temp, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`models dist smoke failed with ${result.status}`);

  writeFileSync(
    path.join(temp, "consumer.ts"),
    'import { ModelsRegistry, type ModelsSnapshot } from "@cloud-pi/models";\nconst value: ModelsSnapshot | undefined = undefined;\nvoid ModelsRegistry;\nvoid value;\n',
  );
  writeFileSync(
    path.join(temp, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: "NodeNext",
        moduleResolution: "NodeNext",
        target: "ES2024",
        types: ["node"],
        typeRoots: [path.join(repoRoot, "node_modules/@types")],
      },
      include: ["consumer.ts"],
    }),
  );
  const typecheck = spawnSync(
    process.execPath,
    [path.join(repoRoot, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json"],
    { cwd: temp, stdio: "inherit" },
  );
  if (typecheck.error) throw typecheck.error;
  if (typecheck.status !== 0) throw new Error(`models declaration smoke failed with ${typecheck.status}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
