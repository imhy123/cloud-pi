# @cloud-pi/client-tui

The terminal client shows committed pi-durable transcript entries, streams
server-committed progress, and executes the selected model plus a local
`@earendil-works/pi-env` daemon for read/write/edit/bash locally. It attaches to
the durable server over authenticated Chord at `/chord` and bridges workspace
operations over the authenticated binary WebSocket tunnel at `/env`; provider
credentials and the workspace never leave this process.

From the repository root, after `npm install`:

```sh
npm run build   # protocol and package output
CLOUD_PI_SERVER_TOKEN=token npm run client -- --host ws://127.0.0.1:10240
npm run client -- --version
npm run client -- --language zh-CN
npm run typecheck -w @cloud-pi/client-tui
npm run test -w @cloud-pi/client-tui
```

The client runs from source using the TUI examples' TypeScript loader.
The protocol entry still resolves to its distribution; the server also consumes
utils/protocol distributions. Build once after installation, and rebuild after
changing those packages; rebuilding is not required for every launch.

## Model and connection

`~/.cloud-pi/client/models.yml` selects the first configured chat model in
`@cloud-pi/models` composition order. Missing/invalid configuration, a missing
token, or an unavailable server keeps the TUI, settings and drafts usable but
disables remote prompts with a localized explanation. The shared persistent
`clientId` lives under `common.clientId` in `~/.cloud-pi/client/client.yml`
(shared with Electron via file-locked atomic updates), while each launch passes
`${clientId}.tui.${pid}` as its runtime `instanceId`. Conversations support
`multi-writer` attachments by default alongside read-only `role: "reader"`
observers, and reconnecting advances the per-conversation epoch.

Terminal diagnostics rotate under `~/.cloud-pi/client/logs/cloud-pi-tui.<DATE>.<PID>.log`.

## Slash commands

Type `/` to browse commands; use the editor's completion keys to select one.
Names remain English. Descriptions and description search use the startup
language selected by `src/i18n/locale.ts`. The banner and commands share this
read-only locale; language changes require restarting the client.

| Command | Behavior |
| --- | --- |
| `/clear` | Clear only the displayed transcript; keep the welcome banner and editor. No server or persisted conversation data is deleted. |
| `/abort` | Cancel the active durable run, provider HTTP request and client shell work. |
| `/quit` | Stop the welcome animation, terminal appearance polling and TUI, then exit. Ctrl+C uses the same exit function. |
| `/settings` | Open the fullscreen settings panel. `Language` offers `English` and `中文（简体）`; saving takes effect after restart. |

All four commands take no arguments. Unknown commands and invocations with arguments
such as `/clear extra` remain ordinary text. Commands are case-sensitive;
leading/trailing whitespace is ignored for dispatch. No `/language` command is
registered.

The command framework is adapted from oh-my-pi v18.18.7. See
[PATCHES.md](./PATCHES.md) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).

## Client configuration

Clients share `~/.cloud-pi/client/client.yml` (`common`, `tui`, and `electron`
sections), and optional per-type `~/.cloud-pi/client/client.tui.yml` overrides
matching YAML paths. `common.language` (or `tui.language` override) accepts
`en` or `zh-CN`; `tui.theme.dark` and `tui.theme.light` select themes for each
terminal appearance. If the language is unset, the client uses the system language
and falls back to English. Settings updates acquire `.client.yml.lock` so
concurrent launches/saves across client types preserve unknown fields, comments,
and non-overlapping edits (writing back to `client.tui.yml` only for keys
already overridden there). A malformed file is not overwritten; fix the file
before saving. The default theme mappings are `titanium` (dark) and `light`
(light). The server configuration is separate. The panel also lists settings from
omp as read-only mock entries; only language and dark/light themes are
implemented. Mock setting labels and descriptions currently retain their
upstream English text.

Settings declarations include static options or a dynamic provider name. Each
option has a stored value and localized label/description. `label.messageKey`
and `description.messageKey` explicitly identify translations; language names
without a message key keep their original text.
`configPath` selects the host's read/write binding, independently of localization.
Dynamic providers receive an abort signal; closing their menu cancels the request
and late results are ignored. Host bindings and providers live in
`src/settings/bindings.ts`.

`--language en` or `--language zh-CN` overrides the saved language for this
process only. Priority: CLI option, configuration, system languages, English.

## Runtime recovery details

Each WebSocket owns its attachment. Socket loss cancels provider work, closes
the `/env` `pi-env` tunnel, and fails pending RPCs; reconnect re-establishes
both `/chord` and `/env` with a new epoch while keeping the same persistent
client/model identity.
Live display reads committed `pi.live`; history is paged and retained beyond the live
window. An uncertain submit keeps its request ID and restores the editor text for
manual retry. Different text is refused until that uncertain input is reconciled.
`common.clientId` is published atomically under `.client.yml.lock`. Model execution
supports keyless auth, disabled automatic auth, and per-request thinking/extraBody
translation; unsupported explicit compat fields fail before attachment.
