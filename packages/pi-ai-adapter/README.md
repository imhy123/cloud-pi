# @cloud-pi/pi-ai-adapter

Shared execution bridge between `@cloud-pi/catalog` / `@cloud-pi/models` and the
published `@earendil-works/pi-ai` (`1.10.0`) runtime, used by both
`@cloud-pi/client-tui` and `@cloud-pi/server`.

Keeping this layer separate from `@cloud-pi/models` allows offline catalog and
configuration consumers to stay free of inference SDK dependencies while sharing
one consistent execution policy across client and server processes.

The adapter marks `google-interactions` as unsupported. Existing Google API support is unchanged.

## Design notes & inspiration

Several core patterns in this package are inspired by
`deepseek-harness`'s `@deepseek-ai/dsh-llm-pi-ai` adapter:

- **Immutable `Models` snapshots** (`PiAiSnapshotStore`): `pi-ai`'s
  `Models.streamSimple()` resolves providers lazily when the stream is consumed.
  Rebuilding a fresh `Models` collection on configuration reloads and capturing
  the active snapshot at stream entry keeps in-flight requests isolated from
  mid-turn changes.
- **Compile-time upgrade drift gates** (`CATALOG_API_DISPOSITION`,
  `PI_AI_API_DISPOSITION`): exhaustive `Record<KnownApi, ApiDisposition>` tables
  over both `@cloud-pi/catalog` and `@earendil-works/pi-ai` cause `tsc` to fail
  immediately when an upstream upgrade introduces an unclassified API protocol.
- **Stream idle watchdog** (`createIdleWatchdog`): bounds per-chunk inactivity
  independently of total request duration (default `120_000` ms, configurable
  via `CLOUD_PI_STREAM_IDLE_TIMEOUT_MS`; `0` disables) and aborts stalled
  upstream connections cleanly.
- **Structured error classification & retry ownership** (`classifyModelError`,
  `parseRetryAfterMs`, `maxRetries: 0`): disables hidden SDK retries so
  `pi-durable` / callers own visible retry scheduling, and normalizes HTTP
  status, `retry-after`, `request-id`, timeout, and transport failures into
  secret-free `ClassifiedModelError` metadata.

## Supported execution APIs

- `openai-completions`
- `openai-responses`
- `anthropic-messages`
- `google-generative-ai`
- `google-vertex`
- `azure-openai-responses`

Catalog-specific compat policies (`extraBody`, `whenThinking`,
`reasoningEffortMap`, `toolStrictMode`, and OpenAI wire fields
`reasoningContentField`, `requiresReasoningContentForToolCalls`,
`requiresAssistantContentForToolCalls`, `supportsToolChoice`) are translated per
request without mutating shared catalog rows. Unknown explicit compat fields are
rejected rather than silently dropped. Keyless (`auth: none`) and
`authHeader: false` endpoints strip only the internal sentinel placeholder while
preserving explicitly configured headers.

## Exports

| Export | Module | Purpose |
| --- | --- | --- |
| `createSingleModelExecution`, `createAdaptedProvider`, `toPiAiModel`, `apiStreams`, `createKeylessStrippingFetch`, `NO_AUTOMATIC_AUTH` | `src/adapter.ts` | Single-model and provider-group `pi-ai` adapters with lazy credential resolution |
| `PiAiSnapshotStore`, `buildPiAiModelsSnapshot`, `installSnapshotProviders` | `src/snapshot.ts` | Immutable `Models` snapshots and forwarding provider installation |
| `CATALOG_API_DISPOSITION`, `PI_AI_API_DISPOSITION`, `SUPPORTED_EXECUTION_APIS`, `isSupportedExecutionApi` | `src/drift-gate.ts` | Compile-time API drift gates and runtime support guard |
| `assertSupportedCompat`, `extractPiAiCompat`, `applyOpenAIWireCompat`, `mergePayloadBody`, `supportedPiAiCompatKeys`, `OPENAI_WIRE_COMPAT`, `SPECIAL_COMPAT` | `src/compat.ts` | Compat validation and encoded payload boundary translation |
| `createIdleWatchdog`, `resolveStreamIdleTimeoutMs`, `StreamIdleTimeoutError`, `DEFAULT_STREAM_IDLE_TIMEOUT_MS`, `STREAM_IDLE_TIMEOUT_ENV` | `src/watchdog.ts` | Per-chunk stream idle timeout watchdog |
| `classifyModelError`, `parseRetryAfterMs` | `src/errors.ts` | Structured model error classification and `retry-after` parsing |

## Usage

```ts
import {
	PiAiSnapshotStore,
	createIdleWatchdog,
	classifyModelError,
	installSnapshotProviders,
} from "@cloud-pi/pi-ai-adapter";
```

## Commands

- Build: `npm run build -w @cloud-pi/pi-ai-adapter`
- Typecheck: `npm run typecheck -w @cloud-pi/pi-ai-adapter`
- Tests: `npm run test -w @cloud-pi/pi-ai-adapter`
- Distribution smoke: `npm run test:dist -w @cloud-pi/pi-ai-adapter`
