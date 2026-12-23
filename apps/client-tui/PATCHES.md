# Adaptations from oh-my-pi

The slash-command framework uses oh-my-pi tag `v18.18.7`, commit
`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`, as its baseline. Paths below are
relative to this application; upstream paths are relative to
`packages/coding-agent/src/`. Each adapted file has a provenance header.

| Local file | Upstream file | Changes and reason |
| --- | --- | --- |
| `src/slash-commands/types.ts` | `slash-commands/types.ts` | Keep metadata, parsed commands and local execution results. Replace session/settings/ACP/TUI runtimes with `clearTranscript`, `showSettings` and `quit`; omit icons, live descriptions and asynchronous handlers, which the local commands do not need. |
| `src/slash-commands/helpers/parse.ts` | `slash-commands/helpers/parse.ts` | Keep `parseSlashCommand` and `parseSubcommand` with their upstream parsing behavior; remove scope/usage/error helpers and use local types. |
| `src/slash-commands/builtin-completions.ts` | `slash-commands/builtin-completions.ts` | Keep generic subcommand completions and static/subcommand inline hints, including their shared helper/options. Remove model, MCP and path-specific dependencies; use local types and `@cloud-pi/tui`. |
| `src/slash-commands/builtin-registry.ts` | `slash-commands/builtin-registry.ts` | Inject specs through a factory; retain name/alias lookup, generic completion materialization and dispatch. Replace omp command aggregation, session adapters, collaboration and plugin operations with synchronous client handlers. Trim submitted input here instead of in omp's input controller. |

New client code:

- `src/slash-commands/builtin-client.ts` defines `/clear`, `/settings` and `/quit`, with
  descriptions translated once when the client starts.
- `src/main.ts` connects the registry to the existing TUI autocomplete provider
  and submission callback. `/clear` clears only the local transcript; `/quit`
  and Ctrl+C share cleanup of the intro animation, appearance polling and TUI.
- `packages/common/src/i18n/client-messages.ts` supplies the TUI catalog; shared
  localized text, errors and i18n live in `@cloud-pi/common`.
- `src/i18n/locale.ts` creates a locale from supplied preferences; `main.ts` loads
  settings explicitly before creating it, with no setter or
  change subscriptions. The banner receives its tip at construction; its unused
  language-switch setter has been removed.
- `test/slash-commands.test.ts` verifies parsing, dispatch, scope of clearing,
  localized completions/search, aliases and generic hint builders.

- `src/settings/store.ts` adapts the YAML configuration concept from
  `coding-agent/src/config/settings.ts` to Node, a single client-shared file,
  validation and atomic writes; agent/project settings layers are omitted.
- `src/settings/definitions.ts` validates and converts the unified `settings.json`
  category/group/setting tree;
  `src/settings/controller.ts` connects them to storage and themes.
- `src/tui/components/settings-selector.ts` adapts the terminal settings list and
  fullscreen interaction from `tui/src/overlays/settings-selector.ts`; language and dark/light theme settings are functional. Other settings are read-only
  mock entries generated from upstream metadata. Tab and status text are localized;
  mock labels and descriptions retain upstream English.
- `src/settings/settings.json` records mock metadata extracted from
  upstream `coding-agent/src/**/*.ts` registry declarations.
- `test/settings.test.ts` checks storage, error handling and the panel.

The TUI `SettingsList` exposes localized search text through an optional API.
No coding-agent configuration system, file-command loader, ACP dispatcher or
omp builtin handlers are included.

`src/settings/bindings.ts` owns language fallback, theme discovery and save effects.
The controller consumes generic definitions and provider callbacks. The component
handles loading, empty/error states and cancellation for dynamic option menus.

`src/cli-options.ts` parses temporary `--language` overrides; `main.ts` exposes
`startClient` so the CLI passes startup options without mutating configuration.

Application host directories and dotenv startup now come from `@cloud-pi/utils/node`;
`src/settings/store.ts` uses `getClientDir()` for its default path. Application
source/dependencies no longer directly import vendored pi-utils. TypeScript
aliases remain for resolving upstream imports inside migrated library sources.

## Durable client runtime (new)

- `src/connection/chord.ts` connects the authenticated Chord endpoint (`/chord`)
  and the binary `/env` `pi-env` tunnel (with optional HTTP/SOCKS5 upstream
  proxy), installs runtime/conversation references, and keeps transport out of
  UI components.
- `src/runtime/executor.ts` runs pi-ai provider streams (`model.invoke`) and
  manages the local `@earendil-works/pi-env` daemon (`localDaemon()`) bridged
  over `/env` via `bridgePiEnvSocket`, replacing the former hand-written
  `NodeExecutionEnv` `env.invoke` dispatcher. It owns operation cancellation,
  tunnel lifetimes, and disposal.
- `src/runtime/headless.ts` is the production headless entry used by the
  separate-process end-to-end test; it is not a fake mode.
- `src/chat/controller.ts` owns the active connection session (`ActiveSession`),
  committed entry view, pending state, reconnect backoff and abort;
  `src/chat/view-parser.ts` isolates opaque wire `view`/`entries` parsing into
  typed `ChatEntry` items (`test/view-parser.test.ts`). `src/models/providers.ts`
  adapts a configured catalog model to installed pi-ai providers.
- `src/models/{service,client-id}.ts` select the first configured chat model and
  persist a non-secret client identity.
- `src/main.ts` renders committed entries and disables remote prompts with a
  localized explanation when offline, unconfigured, or unattached. `/clear` is
  local display only; `/abort` cancels the durable run and client work.
- `src/tui/{transcript-blocks,assistant-message,tool-renderer,chat-frame-provider}.ts`
  separate committed history (retired into native scrollback via
  `TUI.setFrameProvider()` and `HistoryBatch` acknowledgement) from the mutable
  live viewport (`live`, `pending`, `error`, local notices, and footer), using
  omp-compatible `separatorRows` spacing, per-block assistant rendering
  (`thinking` muted italic preview, `markdown`/`text` via `Markdown`,
  `tool_call` via `renderStatusLine` bypassing Markdown), collapsible
  `framedToolCard` tool output cards (`@cloud-pi/tui/render`) with error
  highlighting, and `Ctrl+O` expand/collapse replay
  (`test/chat-frame-provider.test.ts`, `test/transcript-blocks.test.ts`).
- `src/tui/status-line/` merges server and local status snapshots, performs
  priority-based visible-width trimming in the built-in renderer, and supports
  optional custom JS statusline scripts (`test/status-line.test.ts`).
- `test/models-service.test.ts` and `test/headless-entry.ts` cover selection and
  the separate-process test seam.

## Runtime review corrections

New cloud-pi modules under `connection/`, `runtime/`, `models/`, and `chat/` implement
socket-scoped cancellation, bounded ordered result acknowledgements, a stable execution
identity, keyless/disabled-header auth and explicit compat translation. They consume
Chord/pi-ai/pi-durable 1.11.0 as npm dependencies; they are not copied p2 UI code.
History paging, committed LiveDoc presentation, and uncertain-admission request IDs
remain in the client controller. Identity publication uses a staged exclusive link.
`test/runtime-regressions.test.ts` covers these boundaries. The server owns the durable
CodingTools wrappers; actual effects execute through the client's local
`@earendil-works/pi-env` daemon over `/env`.

### DeepSeek OpenAI execution policies

The new execution adapter translates omp's `reasoningContentField`,
`requiresReasoningContentForToolCalls`, `requiresAssistantContentForToolCalls`,
and `supportsToolChoice` at pi-ai's encoded payload boundary. These policies
are bundled catalog defaults as well as user overrides; differing field names
must not reject an otherwise supported provider. A local HTTP regression uses
the built-in DeepSeek model with only a credential and a fixture URL override,
then checks thinking, tool calls, reasoning replay, and omitted tool choice.
Attachment setup errors after connection are distinguished from server outages.

### Durable transcript ID normalization

pi-durable 1.10.0+ serializes entry IDs as numbers. The client normalizes these
at the presentation boundary to string keys; it must not discard numeric IDs.
Otherwise only transient LiveDoc output appears and vanishes when generation
finishes. Controller regressions now use numeric IDs and verify the transition
from partial output to retained committed entries. A real Chord/pi-durable
integration also verifies both user prompts and answers across two turns.
