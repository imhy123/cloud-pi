# Modification log

## Baseline and inventory

Baseline: `oh-my-pi` **v18.18.7**, commit
`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`, configuration sources under
`packages/coding-agent/src/config` plus the extracted TUI model-selector parser.
[SOURCES.json](./SOURCES.json) is the authoritative per-file inventory: origin,
upstream path, commit, upstream SHA-256, and verbatim/adapted/new classification.
TypeScript sources carry matching headers; headerless tooling is recorded in
the inventory.

Run `npm run audit:upstream -w @cloud-pi/models` with a sibling `oh-my-pi`
checkout (or `OH_MY_PI_DIR`). It is read-only unless `--write` is passed.

## Runtime and build

- `package.json`: cloud-pi identity, Node 24 engines, tsup/Vitest scripts,
  and declared workspace/parser dependencies.
- `src/config-file.ts`: `jsonc-parser`/`yaml` replace Bun JSONC/YAML; the shared
  `@cloud-pi/utils/node` writer handles publication. Paths are explicit rather than agent-derived, and empty YAML becomes `{}`. Parser and
  schema diagnostics omit source snippets and invalid values; original parse
  exceptions are not logged.
- `src/models-config-schema-bundle.ts`, `src/models-config-schema.ts`: retain
  upstream schema definitions and normalization; catalog type imports are
  adapted where needed.
- `src/models-config.ts`: catalog `Api`/`ModelSpec` types and an explicit
  config-file factory replace the agent-default singleton.
- `src/custom-models.ts`: catalog types/imports and the extracted pure parser
  replace the TUI dependency.
- `src/model-patch.ts`: catalog types/imports and `node:util` `isDeepStrictEqual`
  replace `Bun.deepEquals`.
- `src/registry.ts`: a focused adaptation of `model-registry.ts`, retaining
  configuration composition without its session/auth/settings/extension closure.
  It uses upstream `mergeDiscoveredModel` before custom/model overrides, so
  provider policies also apply to newly discovered rows. Existing headers are
  preserved before clearing their eager field.
- `src/model-string.ts`: pure parser extracted from upstream
  `packages/tui/src/overlays/model-selector.ts`; classified as adapted.
- `src/resolve-config-value.ts`: cancellable Node child processes replace
  `executeShell`/`ptree`, using vendored env/dir/abort helpers. POSIX cancellation
  terminates the process group; Windows uses taskkill. Shared commands remain
  live until their last consumer cancels.
- `src/model-provider-discovery.ts`: catalog imports replace runtime imports;
  AuthStorage/OAuth-account helpers remain host responsibilities.
- `src/model-discovery.ts`: catalog types/imports, `process.env`, a discovery-only
  bearer helper, and an Apple availability host seam replace pi-ai dependencies.
- `src/index.ts` is new: the explicit public export surface. The original local
  atomic writer moved to `packages/utils/src/node/atomic-file.ts`; config-file
  imports `@cloud-pi/utils/node` without changing migration write semantics.
- Build: tsup emits ESM plus declarations. Vendored utils/omptype are bundled;
  utils/node, catalog, YAML and JSONC parsers remain declared external dependencies.

## Tooling and host integration

- `apps/client-tui/src/models/service.ts` is new: it supplies client config/cache
  paths, owns the registry lifecycle, and localizes sanitized diagnostics.
  Startup loads offline after environment initialization; quit disposes the registry.
- `scripts/provenance.mjs` and `scripts/test-dist.mjs` are new cloud-pi tools.
  The shared provenance audit compares actual contents for every file type,
  including Markdown, JSON, generated/headerless sources and licenses.

## Behavior and compatibility boundaries

- Configuration/cache paths are explicit; discovery never falls back to the
  agent models.db. Built-in managers preserve credential-scoped namespaces;
  configured discovery scopes its cache by type, endpoint and credential hash.
- Provider headers resolve at the network boundary and remain lazy on returned
  and cached models. Built-in requests receive user headers only on the provider
  origin; metadata fallback sites do not receive them.
- Cached rows omit headers and API keys. Snapshots omit raw keys, headers and
  command text; `resolveRequestAuth` is the registry's credential-returning boundary.
- Reload cancels old work and rejects publications from older configuration
  generations. Dispose cancels HTTP and credential consumers; it does not kill
  a shared command still needed by another consumer.
- Only configuration composition is retained from `model-registry.ts`.
  AuthStorage, OAuth login/refresh, API registry, settings, session ownership,
  attestation, provider SDK and mirror machinery are excluded.
- `auth: oauth` is parsed/shaped but does not authenticate. `transport: pi-native`
  is metadata, not an implemented gateway protocol.
- Special OAuth/account-expanded providers (`google-antigravity`,
  `google-gemini-cli`, `openai-codex`) have no built-in manager here;
  refresh reports `discovery.unavailable` without the required host capability.
  Apple Foundation Models reports `discovery.unsupported-capability` without a bridge.
- `api-key-resolver.ts`, `model-resolver.ts`, `settings.ts`, `model-settings.ts`,
  `compaction-threshold.ts` and the extension/auth closure are not vendored.
  Inference, pi-durable adaptation, client/server exchange and `/models` UI are
  not implemented in this package.

## Tests

No upstream test files were copied. New Vitest coverage follows the upstream
behavior contracts inspected in the coding-agent tests:

- `config-file.test.ts`: missing/empty, yml/yaml precedence, JSON migration,
  explicit JSONC, no rewrite, parse errors.
- `schema.test.ts`: key-only built-in, custom constraints, API/kind/limits,
  full compat/thinking/transport/Bedrock, unknown keys.
- `composition.test.ts`: override precedence, deep compat, custom models,
  explicit false/zero, headers, same-id replacement.
- `resolve-config-value.test.ts`: env/literal, exact case, deferred/cached
  commands, invalidation, header layering, lazy load.
- `opencode-go.test.ts`: key-only load/routes, authenticated fixture discovery,
  authoritative roster, reasoning compat through refresh, cache persistence and
  credential isolation.
- `discovery.test.ts`: configured OpenAI model list, failure fallback, timeout,
  overrides after refresh, endpoint isolation, unsupported capability.
- `lifecycle.test.ts`: no import side effects, reload removal, disposal abort.
- `apps/client-tui/test/models-service.test.ts`: missing/invalid config does not
  throw, localized diagnostics, client paths.
- `test/review-regressions.test.ts`: eight new regressions for redacted
  diagnostics, provider overlays, lazy headers, metadata-origin isolation,
  reload generations, command cancellation and shared command consumers.
- Discovery/distribution fixtures inspect request headers through the standard
  `Headers` interface. The distribution smoke test covers built ESM and declarations.
- Tests use no real credentials or live providers. OpenCode fixtures return 404
  for models.dev fallback requests. Development validation used Node 26;
  minimum Node 24 and Windows process-tree cancellation were not exercised here.

## Data, documentation and licenses

- No additional bundled model snapshot or KDL rule tree is copied into this
  package; catalog remains their owner.
- `LICENSE` retains upstream MIT notices and adds the cloud-pi contributor
  copyright, so it is classified as adapted.
- Extracted registry/parser units retain their upstream paths in headers and
  `SOURCES.json`; they are not classified as original new files.
- README and modification notes describe the current port and its exceptions;
  English and Chinese versions carry the same structure and file inventory.

- `src/registry.ts`: request auth now also exposes explicit keyless/authHeader policy,
  allowing executors to preserve keyless and disabled automatic-header semantics.
  This remains a lazy request boundary and does not change offline loading.
