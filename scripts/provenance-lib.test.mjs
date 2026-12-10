import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { BASELINE_COMMIT, runProvenance } from "./provenance-lib.mjs";

const upstreamRepo = process.env.OH_MY_PI_DIR ?? path.resolve(import.meta.dirname, "../../oh-my-pi");

test("provenance compares Markdown, JSON, headerless generated TS and license contents", t => {
  const root = mkdtempSync(path.join(tmpdir(), "cloud-pi-provenance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sources = {
    "README.md": "packages/catalog/README.md",
    "rules.json": "packages/catalog/src/compat/rules.json",
    "generated.ts": "packages/catalog/src/compat/provider-ids.ts",
    LICENSE: "packages/catalog/LICENSE",
  };
  for (const [file, source] of Object.entries(sources)) {
    const bytes = execFileSync("git", ["-C", upstreamRepo, "show", `${BASELINE_COMMIT}:${source}`]);
    writeFileSync(path.join(root, file), file === "LICENSE" ? bytes : Buffer.concat([bytes, Buffer.from("\n")]));
  }
  const options = {
    root,
    name: "provenance-regression",
    tag: "test",
    roots: Object.keys(sources),
    upstreamRepo,
    mapUpstream: file => sources[file],
    headerless: new Set(["generated.ts"]),
    // Even an accidental new-file declaration must not hide a known extraction.
    newFiles: new Set(["README.md"]),
    sourceOverrides: { "README.md": sources["README.md"] },
  };
  runProvenance({ ...options, write: true });
  const manifestPath = path.join(root, "SOURCES.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const entry of manifest.files) {
    assert.equal(entry.kind, entry.file === "LICENSE" ? "verbatim" : "adapted");
  }
  runProvenance({ ...options, write: false });
  const README = manifest.files.find(entry => entry.file === "README.md");
  README.kind = "verbatim";
  writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => runProvenance({ ...options, write: false }), /stale kind/);
  runProvenance({ ...options, write: true });
  writeFileSync(
    path.join(root, "LICENSE"),
    readFileSync(path.join(root, "LICENSE"), "utf8") + "\nContributor notice\n",
  );
  assert.throws(() => runProvenance({ ...options, write: false }), /stale kind/);
});
