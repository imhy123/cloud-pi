# @cloud-pi/protocol

Versioned, peer-symmetric `command` / `reply` protocol schemas and Chord RPC
contracts shared by cloud-pi clients (`tui`, `electron`, `web`, `headless`) and
the durable server. Package version `0.0.1`, `PROTOCOL_VERSION = 1`, Chord
`1.10.0`.

## Structure

- **Protocol envelope** (`src/protocol.ts`): `PROTOCOL_VERSION`, `PeerRole`
  (`client | server`), `MessageKind` (`command | reply`), `CommandEnvelope`,
  `ReplyEnvelope`, and bounded wire primitives.
- **Unified commands & replies** (`src/commands.ts`):
  - `COMMAND_CATALOG`: single source of truth declaring allowed senders and
    streaming semantics for every command (`hello`, `model.invoke`,
    `env.invoke`, `tool.invoke`, `task.cancel`, `settings.update`,
    `conversation.submit`, `conversation.abort`, `conversation.next`,
    `conversation.history`).
  - `PeerCommandCapabilitiesSchema` (`{ accepts, emits }`),
    `DEFAULT_SERVER_COMMANDS`, and `DEFAULT_CLIENT_COMMANDS` so both peers
    advertise symmetrically which commands they accept and emit during `hello`.
  - Strictly two message kinds: `CommandMessageSchema` (`kind: "command"`) and
    `ReplyMessageSchema` (`kind: "reply"`, supporting `seq` and `final` for
    streaming responses).
- **Models** (`src/models.ts`): secret-free `ModelInfoSchema` aligned with
  `@cloud-pi/models` `ModelSummary`, plus structured `ModelErrorMetaSchema`.
- **Capabilities** (`src/capabilities.ts`): `ClientTypeSchema`,
  `DisplayCapabilitiesSchema`, `CLIENT_CAPABILITY_PRESETS`,
  `resolveDisplayCapabilities`, and `ClientToolDescriptorSchema`.
- **Typed content** (`src/content.ts`): `ContentBlockSchema` (`text`,
  `markdown`, `thinking`, `tool_call`, `tool_result`, `image`, `status`) and
  `ConversationMessageSchema`.
- **Chord contracts** (`src/contracts/`): `Runtime` (`attach`, `next`, `push`,
  `detach`) and `Conversation` (`history`, `submit`, `abort`, `next`).

Browser-safe: no filesystem, credentials, TUI, model resolver, or startup side
effects.

```ts
import {
	CHORD_PATH,
	CLIENT_CAPABILITY_PRESETS,
	COMMAND_CATALOG,
	Conversation,
	DEFAULT_CLIENT_COMMANDS,
	DEFAULT_SERVER_COMMANDS,
	PROTOCOL_VERSION,
	Runtime,
} from "@cloud-pi/protocol";
```

The server serves these contracts on `/chord`; the client connects with the
shared development bearer (`CLOUD_PI_SERVER_TOKEN`) in the WebSocket handshake
header. The protocol never carries provider credentials.

Build: `npm run build -w @cloud-pi/protocol`.
Tests: `npm run test -w @cloud-pi/protocol`.
Distribution: `npm run test:dist -w @cloud-pi/protocol`.
