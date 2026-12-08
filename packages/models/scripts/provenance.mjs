import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runProvenance } from "../../../scripts/provenance-lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrated = new Set([
  "config-file.ts",
  "custom-models.ts",
  "model-discovery.ts",
  "model-patch.ts",
  "model-provider-discovery.ts",
  "models-config-schema-bundle.ts",
  "models-config-schema.ts",
  "models-config.ts",
  "resolve-config-value.ts",
]);
runProvenance({
  root,
  name: "@cloud-pi/models",
  tag: "models",
  roots: [
    "src",
    "test",
    "scripts",
    "LICENSE",
    "package.json",
    "README.md",
    "README_cn.md",
    "PATCHES.md",
    "PATCHES_cn.md",
    "THIRD-PARTY-NOTICES.md",
  ],
  mapUpstream: file => {
    if (file === "LICENSE") return "packages/coding-agent/LICENSE";
    const name = file.startsWith("src/") ? file.slice(4) : undefined;
    if (name && migrated.has(name)) return `packages/coding-agent/src/config/${name}`;
    return null;
  },
  newFiles: new Set([
    "package.json",
    "README.md",
    "README_cn.md",
    "PATCHES.md",
    "PATCHES_cn.md",
    "THIRD-PARTY-NOTICES.md",
    "src/index.ts",
    "test/setup.ts",
    "test/helpers/temp.ts",
    "test/config-file.test.ts",
    "test/schema.test.ts",
    "test/composition.test.ts",
    "test/resolve-config-value.test.ts",
    "test/opencode-go.test.ts",
    "test/discovery.test.ts",
    "test/lifecycle.test.ts",
    "scripts/test-dist.mjs",
    "scripts/provenance.mjs",
  ]),
  sourceOverrides: {
    "src/model-string.ts": "packages/tui/src/overlays/model-selector.ts",
    "src/registry.ts": "packages/coding-agent/src/config/model-registry.ts",
  },
  changes: {
    "package.json": "cloud-pi package identity and Node build/test scripts.",
    LICENSE: "Upstream MIT license with the cloud-pi contributor copyright added.",
    "src/config-file.ts":
      "Node JSONC/YAML, redacted parsing diagnostics/logs, shared @cloud-pi/utils/node atomic writer, explicit path, empty-file normalization.",
    "src/models-config.ts": "catalog types and explicit config-file factory.",
    "src/custom-models.ts": "catalog types and local model-string parser.",
    "src/model-patch.ts": "catalog types and node:util deep equality.",
    "src/resolve-config-value.ts":
      "Cancellable Node command processes with shared-consumer lifetimes and vendored env/dir/abort helpers.",
    "src/model-provider-discovery.ts": "Removed AuthStorage/OAuth-account host functions.",
    "src/model-discovery.ts": "Catalog imports, process.env, host seams, discovery-only bearer.",
    "src/registry.ts":
      "Focused lifecycle with generation-guarded refresh, cancellable credentials, late header/auth policy resolution and upstream discovered-model merges.",
    "src/model-string.ts": "Extracted pure provider/model selector parser without TUI dependencies.",
    "test/setup.ts": "Per-worker HOME/XDG isolation so tests never write the real client config.",
  },
  headerless: new Set(["scripts/test-dist.mjs", "scripts/provenance.mjs"]),
  skip: [/^scripts\/provenance\.mjs$/],
});
