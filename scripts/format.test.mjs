import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { collectVerbatimExclusions, findSourcesManifests, resolveTargetFiles } from "./format.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");

test("collectVerbatimExclusions resolves all SOURCES.json manifests including src-relative TUI entries", () => {
  const manifests = findSourcesManifests(repoRoot);
  assert.equal(manifests.length, 11);

  const verbatim = collectVerbatimExclusions(repoRoot);
  assert.ok(verbatim.size >= 650, `expected >= 650 verbatim files, got ${verbatim.size}`);
  // packages/tui/SOURCES.json stores paths relative to packages/tui/src/
  assert.ok(verbatim.has("packages/tui/src/autocomplete.ts"));
  // package-root-relative SOURCES.json entries
  assert.ok(verbatim.has("packages/catalog/src/models.json"));
  assert.ok(verbatim.has("packages/vendor/omp/omptype/src/index.ts"));
  assert.ok(verbatim.has("packages/web-ui/src/theme/styles/base.css"));
  assert.ok(verbatim.has("apps/client-electron/src/duration-env.ts"));
});

test("resolveTargetFiles excludes all verbatim files and retains new and adapted files", () => {
  const verbatim = collectVerbatimExclusions(repoRoot);
  const targets = resolveTargetFiles(repoRoot, [], { verbatim });
  const targetSet = new Set(targets);

  for (const file of verbatim) {
    assert.equal(targetSet.has(file), false, `verbatim file leaked into format targets: ${file}`);
  }
  // Adapted and new files are included under Option B
  assert.ok(targetSet.has("apps/server/src/main.ts"));
  assert.ok(targetSet.has("apps/client-electron/src/main.ts"));
  assert.ok(targetSet.has("apps/client-web/src/App.tsx"));
  assert.ok(targetSet.has("packages/web-ui/src/components/WorkspaceShell.tsx"));
  assert.ok(targetSet.has("packages/web-ui/src/primitives/Button.tsx"));
  assert.ok(targetSet.has("packages/tui/src/compat/keys-engine.ts"));
  // Metadata manifests and lockfiles stay excluded
  assert.equal(targetSet.has("package-lock.json"), false);
  assert.equal(targetSet.has("packages/tui/SOURCES.json"), false);
});

test("resolveTargetFiles still excludes verbatim files when passed explicitly", () => {
  const verbatim = collectVerbatimExclusions(repoRoot);
  const explicitTargets = resolveTargetFiles(
    repoRoot,
    ["packages/tui/src/autocomplete.ts", "packages/tui/src/compat/keys-engine.ts"],
    { verbatim },
  );
  assert.deepEqual(explicitTargets, ["packages/tui/src/compat/keys-engine.ts"]);
});
