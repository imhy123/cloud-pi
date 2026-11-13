# @cloud-pi/models

omp-compatible model configuration for cloud-pi. Baseline: `oh-my-pi`
**v18.18.7** (`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`).

The package reads the upstream `models.yml` shape, validates it, composes built-in
and custom models, resolves credentials lazily, and performs explicit discovery.
It does **not** implement inference, OAuth login/refresh, an auth-gateway
transport, pi-durable model adaptation, client/server model exchange, or a
`/models` UI.

## Paths and precedence

Hosts pass explicit paths; the package never defaults to an agent directory.

| Purpose | Client default |
| --- | --- |
| Models config | `~/.cloud-pi/client/models.yml` |
| YAML fallback | `~/.cloud-pi/client/models.yaml` (only when `.yml` is absent) |
| Discovery cache | `~/.cloud-pi/client/models.db` |

Legacy `models.json` beside a `.yml` path is migrated on first load when no YAML
file exists. The migration is atomic, owner-only (`0600`), leaves the legacy file
in place, and never overwrites an existing YAML file. Explicit `.json`/`.jsonc`
paths are read directly without migration.

An absent configuration is valid and means bundled models only. Empty YAML is
also valid. A valid file is never rewritten. An invalid file is not partially
applied: the registry serves bundled models only and reports structured
diagnostics. A valid file is never rewritten.

## Configuration

The root is `providers`; there is no `client`/`client-tui` wrapper.

A built-in provider accepts only its credential:

```yaml
providers:
  opencode-go:
    apiKey: OPENCODE_GO_API_KEY
```

`apiKey` values are resolved like all config values: an exact-case environment
variable when nonempty, otherwise the literal string, or a deferred `!command`
until an explicit credential probe/discovery. Built-in `api`, `baseUrl`,
`models`, routing, and discovery defaults come from `@cloud-pi/catalog`.

A custom provider keeps the full upstream schema:

```yaml
providers:
  local-gateway:
    baseUrl: http://127.0.0.1:11434/v1
    api: openai-completions
    auth: none
    headers:
      X-Client: cloud-pi
    models:
      - id: local-model
        name: Local Model
        input: [text]
        contextWindow: 32768
        maxTokens: 8192
        compat:
          supportsReasoningEffort: false
    modelOverrides:
      local-model:
        name: Local Model Override
        headers:
          X-Model: local-model
```

The schema preserves provider/model `baseUrl`, `headers`, `authHeader`,
`auth: apiKey | none | oauth`, `models`, `modelOverrides`, reference inheritance,
variant/alias selectors, thinking vocabulary (including legacy
`minLevel`/`maxLevel`/`levels`), tokenizer, limits, pricing, Bedrock fields,
`remoteCompaction`, `transport: pi-native` metadata, and the declared compat shape
(`supportsReasoningEffort`, `whenThinking`, routing, `extraBody`, ...). Unknown
root keys are ignored; unknown compat keys are retained and reported as
diagnostics.

`modelRoles`, `enabledModels`, and provider selection order belong to
`config.yml` upstream and are not moved into `models.yml`.

## Composition order

Offline load composes, per provider:

1. bundled catalog rows;
2. provider-level overrides (`baseUrl` scoping, headers, compat, transport,
   remote compaction, Bedrock request metadata);
3. compatible cached discovery rows from the explicit cache path;
4. same-id custom definitions replacing bundled rows;
5. new custom models;
6. `modelOverrides` and variant/alias re-keying;
7. configured discovery policies (LiteLLM, llama.cpp URL normalization).

Explicit `false`, zero prices, explicit limits, and custom headers win. Headers
are retained as lazy resolvers, never as resolved values in model objects or
snapshots. An online refresh runs the catalog manager over the same static
slice, then reapplies custom models and `modelOverrides`, so user configuration
still wins. An authoritative roster drops bundled-only ids but keeps configured
custom models.

## Credentials and redaction

`resolveConfigValue` preserves upstream timing:

1. `!command` is deferred;
2. other strings use an exact-case environment lookup, then the literal;
3. environment/literal values stay live; successful commands are cached with
   failure backoff and explicit invalidation.

Load, card/prompt inspection, logging, offline cache reads, and snapshots never
execute commands. Commands run only from `resolveRequestAuth`, explicit online
refresh, or a future request boundary. Commands run through Node child
processes with the upstream 10-second timeout, trimmed output, process-group
kill on POSIX, and cancellation by registry disposal.

Snapshots contain model metadata only: no `apiKey`, raw `Authorization`, command
text, or command output. `resolveRequestAuth(model)` is the explicit credential
API for a future executor; it may return an API key and resolved headers.

`auth: oauth` keeps upstream request-shaping metadata only; it does not log in.
`transport: pi-native` is metadata; the gateway protocol is not implemented.
A future host can inject stored/OAuth credentials through `CredentialHost`.

## Lifecycle

```ts
import { ModelsRegistry } from "@cloud-pi/models";

const registry = new ModelsRegistry({
  configPath,
  cachePath,
  fetch,                 // optional, for tests or a host fetch
  credentialHost,        // optional stored/OAuth host
});

await registry.load();   // offline only; no commands, network, or directory writes
registry.snapshot();     // redacted provider/model metadata
registry.models();       // built rows with lazy header resolvers
await registry.refresh({ providers: ["opencode-go"] }); // explicit online
registry.dispose();      // abort outstanding HTTP refreshes
```

Importing the package performs no I/O. Construction performs no I/O. `load()`
reads the explicit config, reads the explicit cache, and builds the snapshot.
Online refresh is explicit and never blocks client startup.

## Discovery and cache

Built-in descriptors from `@cloud-pi/catalog/provider-models` are used for
provider-specific discovery, including key-scoped `opencode-go` rosters and
per-id OpenAI/Responses/Anthropic/Google routing. A configured `discovery` block
uses the catalog's protocol implementations (`ollama`, `llama.cpp`, `lm-studio`,
`openai-models-list`, `proxy`, `litellm`, `apple-foundation-models`) rather than
a generic `/models` call.

Cache rows live only in the explicit `cachePath`; the agent cache is never used.
Built-in credential-scoped providers namespace by credential/endpoint.
Configured discovery namespaces by type, endpoint, and credential, and never
stores secrets. Stale/failed refresh falls back to bundled/cached rows and
reports a structured diagnostic.

Platform capabilities that cloud-pi lacks (for example Apple's on-device bridge)
produce `discovery.unsupported-capability`; they never return a silent empty
success. OAuth account expansion for special built-in providers remains a host
capability.

## Compatibility table

| Area | Status |
| --- | --- |
| omp `models.yml` schema, validation, legacy migration | Supported |
| Built-in key-only provider overrides | Supported |
| Custom providers/models, baseUrl/api/auth/headers | Supported |
| Full compat/thinking/pricing/limits/Bedrock/remote compaction fields | Parsed and composed |
| `modelOverrides`, alias/variant selectors, deep merges | Supported |
| Env/literal/`!command` resolution timing and caching | Supported |
| Offline bundled + cache composition | Supported |
| Explicit API-key/keyless discovery (`opencode-go`, configured protocols) | Supported with injected fetch |
| Credential/endpoint cache isolation | Supported |
| OAuth login/refresh, stored credential database | Host-dependent, not implemented |
| `transport: pi-native` gateway execution | Metadata only |
| LLM inference and pi-durable Models bridge | Not implemented |
| `/models` TUI, model browser, provider editor | Not implemented |
| Client/server model or key exchange | Not implemented |

## Development

```sh
npm run typecheck -w @cloud-pi/models
npm run build -w @cloud-pi/models
npm run test -w @cloud-pi/models
npm run test:dist -w @cloud-pi/models
npm run audit:upstream -w @cloud-pi/models
```

See [PATCHES.md](./PATCHES.md) for upstream adaptations and
[SOURCES.json](./SOURCES.json) for the per-file inventory.

Reload cancels pending refresh/credential consumers and rejects stale results.
Dispose terminates a credential command when no other consumer needs it.
Diagnostics and logs never include YAML source snippets or invalid field values.
