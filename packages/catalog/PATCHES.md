# Modification log

## Baseline and inventory

Baseline: `oh-my-pi` **v18.18.7**, commit
`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`, package `packages/catalog`.
[SOURCES.json](./SOURCES.json) is the authoritative per-file inventory: origin,
upstream path, commit, upstream SHA-256, and verbatim/adapted/new classification.
TypeScript sources carry matching headers except explicitly inventoried generated
files. JSON stays comment-free; KDL retains upstream comments. Both are inventoried.

Run `npm run audit:upstream -w @cloud-pi/catalog` with a sibling `oh-my-pi`
checkout (or `OH_MY_PI_DIR`). It is read-only unless `--write` is passed.

## Runtime and build

- `package.json`: cloud-pi identity, Node 24 engines, tsup/Vitest scripts, and
  workspace dependencies replace the upstream Bun manifest.
- `src/model-cache.ts`: `node:sqlite` through the vendored adapter replaces
  `bun:sqlite`; deterministic SHA-256-prefix hashes replace `Bun.hash`; the cache
  schema is v16 and the materialization policy is v2 so old Bun-hashed rows are
  invalidated.
- `src/model-manager.ts`: deterministic hash and `merge-v6` fingerprint.
- `src/provider-models/openai-compat.ts`: `process.env` for environment reads and
  `node:zlib` `zstdDecompressSync` for zstd response bodies.
- `src/provider-models/cache-provider-id.ts`, `src/provider-models/special.ts`,
  `src/wire/factory-droid.ts`: `process.env` and the deterministic hash.
- `src/compat/collapse.ts`: `node:util` `isDeepStrictEqual` replaces
  `Bun.deepEquals`.
- `src/discovery/gitlab-duo-workflow.ts`: `process.env`.
- `src/discovery/protobuf.ts`: `Buffer` base64 replaces `Uint8Array.toBase64`.
- `src/provider-models/google.ts`: dropped the global `fetch.preconnect`
  fallback; Node has no preconnect API.
- Build: tsup emits ESM plus declarations for the root, documented subpaths, and
  every `src/**` module. `@oh-my-pi/pi-utils` and `@oh-my-pi/omptype` are bundled
  from workspace source rather than resolved through private source paths.
- Verbatim JSON imports in `src/compat/{auth,behavior,cascade,providers,taxonomy}.ts`:
  these five files intentionally retain upstream bare `import rules from "./rules.json"`
  without `with { type: "json" }` so they remain `verbatim` in `SOURCES.json`.
  Consumers and tests load `@cloud-pi/catalog` via the tsup-built `dist/` output
  or Vitest (both inline JSON); direct native Node ESM execution of raw `src/compat/*.ts`
  is intentionally unsupported.

## Tooling and host integration

- `scripts/compile-compat.ts`, `scripts/compat-compiler/index.ts`: Node fs and
  `fileURLToPath` replace `Bun.write`, `Bun.file`, and `import.meta.dir`. Offline
  `rules.json`, `auth-ids.ts`, and `provider-ids.ts` regeneration is deterministic.
- `scripts/generate-protocols.ts`, `scripts/proto-parser.ts`: `fs.globSync` and
  Node fs read/write replace Bun glob/file APIs. The protocol generator still
  expects an upstream `oh-my-pi` checkout for its `.proto` inputs; that input
  tree is not part of cloud-pi, so it is preserved but not exercised here.
- `scripts/generate-models.ts`: Node argv/fs replace Bun APIs. The exported
  `generateModels({ provider?, host?, outputPath? })` accepts optional credential,
  discovery-preparation, and GitLab model hooks defined in `generation-host.ts`.
  CLI `--host` loads a local ESM default export; invalid hooks fail before
  generation. Missing hooks use environment credentials and snapshot/seed
  fallback instead of throwing stub errors. CLI startup explicitly initializes
  dotenv using the vendored agent bootstrap, without loading client dotenv files;
  programmatic calls leave initialization to their host.
  The retained generator is not currently used by cloud-pi application startup
  or its development workflow. Live generation is not a build/test prerequisite. `buildGeneratedModel` and
  `mergePreviousSnapshotModels` remain available to catalog tests.
- `bench/classify.bench.ts`: `performance.now()` replaces `Bun.nanoseconds()`.
- `scripts/test-dist.mjs` and `scripts/provenance.mjs` are new cloud-pi tools.

## Behavior and compatibility boundaries

- Importing catalog does not perform network discovery, write files, load
  dotenv or mutate the host environment. Hosts explicitly opt into
  `initializeEnvironment` where needed.
- Provider catalog/discovery coverage does not imply that inference, OAuth or
  pi-durable provider execution is connected. Those runtimes are outside this package.
- Protocol generation retains its upstream `.proto` input dependency; live
  generation is an explicit maintenance operation, not a build/test prerequisite.

## Tests

- 133 isolated upstream tests run under Vitest in `test/*.test.ts`. Changes are
  mechanical: `bun:test` → `vitest`, `Bun.env` → `process.env`, `Bun.write`/
  `Bun.file` → Node fs, `Bun.serve` → a Node `http` helper, `bun:sqlite` →
  the vendored `Database` adapter, `Bun.deepEquals` → `isDeepStrictEqual`, and
  `@oh-my-pi/pi-catalog/*` → `@cloud-pi/catalog/*`. Assertions are preserved.
- `test/helpers/http-server.ts` and `test/helpers/vitest-clock.ts` are new.
- `test/generation-host.test.ts`: injected credentials/preparation, auth handle
  cleanup, async GitLab hooks, no-host fallback, isolated output and CLI host loading.
- `test/compat-parity.test.ts`: a 30s per-test budget for the complete catalog
  traversal; all parity assertions remain intact.
- 26 upstream integration tests moved to `test/integration/` and are excluded
  from Vitest and from the package tsconfig. They import the upstream
  `@oh-my-pi/pi-ai` request/registry/OAuth runtime, which cloud-pi does not
  vendor. They remain as reference coverage for a future host and are not
  claimed as passing.
- `test/discovery-null-limits.test.ts` no longer asserts Bun's per-request
  `tls.ca`; Node applies `NODE_EXTRA_CA_CERTS` at process start, and the test
  asserts discovery leaves TLS to Node.

## Data, documentation and licenses

- `src/models.json`, `src/compat/rules.json`, `src/compat/auth-ids.ts`,
  `src/compat/provider-ids.ts`, `src/discovery/cursor-proto.ts`, and
  `src/discovery/devin-proto.ts` come from the pinned baseline, not live refreshes.
  Generated TypeScript identities/codecs omit provenance headers so deterministic
  regeneration stays byte-identical; their provenance is recorded in `SOURCES.json`.
- `LICENSE` and `CHANGELOG.md` are verbatim copies. `README.md` is adapted for the
  cloud-pi Node port; it is not classified as verbatim.
- The shared audit compares actual content for Markdown, JSON, generated/headerless
  files and licenses as well as TypeScript source bodies.
