# Implementation notes

This package contains original cloud-pi protocol schemas and Chord contracts
using published Chord 1.10.0; there is no vendored upstream baseline.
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
