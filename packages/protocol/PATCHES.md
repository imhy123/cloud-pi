# Implementation notes

This package contains original cloud-pi protocol schemas and Chord contracts
using published Chord 1.11.0; there is no vendored upstream baseline.
`SOURCES.json` inventories original files.

- All protocol messages are unified into two peer-symmetric kinds
  (`kind: "command"` and `kind: "reply"`) carrying `version: PROTOCOL_VERSION`,
  `command`, `requestId`, optional `sender` (`"client" | "server"`), optional
  streaming markers (`seq`, `final` on replies), and an isolated `payload`.
- `COMMAND_CATALOG` defines each command's allowed senders and streaming flag;
  both peers advertise their runtime `commands: { accepts, emits }` capabilities
  symmetrically during the `hello` handshake.
- `ModelInfoSchema` aligns with `@cloud-pi/models` `ModelSummary` while keeping
  `@cloud-pi/protocol` free of workspace runtime dependencies and credentials.
- `ConversationMessageSchema` and `ContentBlockSchema` replace opaque JSON
  views so the server projects `pi-durable` records once and every client
  (`tui`, `electron`, `web`, `headless`) consumes typed blocks according to its
  `DisplayCapabilities`.
- `src/session.ts` introduces the Roam-aligned session domain schemas
  (`WorkspaceId`, `ROOT_WORKSPACE_ID`, `SERVER_LOCAL_MACHINE_ID`,
  `SessionLocationSchema`, `ResourceRoleSchema`, `SessionCapabilitiesSchema`,
  and `WhenBusySchema`).
- `ENV_PATH` (`/env`) and the `env.tunnel` command replace the former
  `env.invoke` reverse RPC and `EnvMethodSchema` so native clients stream
  workspace operations through `@earendil-works/pi-env`.
- `src/status.ts` and `src/utils/status-utils.ts` define server/local statusline
  snapshot schemas and merge helpers.

## Session model selection

The Conversation contract adds `setModel` with attachment ID, epoch, provider and model ID. Resuming a session preserves its selected model.
