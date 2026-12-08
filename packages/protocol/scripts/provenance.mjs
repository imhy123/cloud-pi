import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runProvenance } from "../../../scripts/provenance-lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
runProvenance({
  root,
  name: "@cloud-pi/protocol",
  tag: "protocol",
  roots: ["src", "test", "LICENSE", "README.md", "README_cn.md", "PATCHES.md", "PATCHES_cn.md", "package.json"],
  mapUpstream: () => null,
  newFiles: new Set([
    "src/index.ts",
    "test/protocol.test.ts",
    "package.json",
    "README.md",
    "README_cn.md",
    "LICENSE",
    "PATCHES.md",
    "PATCHES_cn.md",
  ]),
  changes: {
    "src/index.ts": "New Chord contracts and JSON-safe wire schemas; no upstream provenance.",
    "test/protocol.test.ts": "New protocol schema and operation-allowlist tests.",
  },
  skip: [/^scripts\//],
});
