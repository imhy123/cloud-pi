# Protocol

`@cloud-pi/protocol` defines the versioned (`PROTOCOL_VERSION = 1`), peer-symmetric `command` / `reply` contract transported over Chord (`/chord`, `CHORD_PATH`), alongside the `/env` (`ENV_PATH`) endpoint for binary `@earendil-works/pi-env` workspace tunneling.

## Envelope Structure

Every message is either a `command` or a `reply` carrying:

- `version`: `1`
- `kind`: `"command"` | `"reply"`
- `command`: command name from `COMMAND_CATALOG`
- `requestId`: correlation identifier
- `sender`: optional `"client"` | `"server"`
- `payload`: isolated business payload
- `seq` / `final` (replies): streaming sequence and completion marker

## `hello` Handshake & Capability Negotiation

When connecting, the client sends `hello` with:

- `clientId` (persistent owner identity) and `instanceId` (`${clientId}.${clientType}.${pid}`)
- `clientType`: `"tui"` | `"electron"` | `"web"` | `"headless"`
- `role`: optional `"writer"` | `"reader"` (`multi-writer` by default; `reader` attaches as a read-only observer)
- `commands`: `{ accepts, emits }` capability declaration
- `tools`: declared tool list (empty for `web`)
- `models` / `activeModel`: local client models (omitted by `web`)

## Core Commands

| Command | Direction | Streaming | Purpose |
| --- | --- | --- | --- |
| `hello` | Client → Server | No | Authenticate, negotiate capabilities, attach or create session |
| `conversation.submit` | Client → Server | No | Submit user input or slash control (with optional `whenBusy`: `"steer"` \| `"followUp"` \| `"reject"`) |
| `conversation.abort` | Client → Server | No | Abort active generation and tools |
| `conversation.history` | Client → Server | No | Page historical transcript entries |
| `conversation.listSessions` | Client → Server | No | List sessions filtered by `clientId` / `clientIds` / `userId` |
| `conversation.newSession` | Client → Server | No | Open a fresh conversation on the server |
| `conversation.resumeSession` | Client → Server | No | Attach or switch the client to an existing conversation |
| `conversation.setModel` | Client → Server | No | Change the model of an idle session with configure permission |
| `model.invoke` | Server → Client | Yes | Reverse RPC to stream a client-local model response |
| `env.tunnel` | Client ↔ Server | Yes | Capability negotiating the authenticated binary `/env` `@earendil-works/pi-env` tunnel |

## Remote Execution Environment (`/env` `pi-env` Tunnel)

Native clients (`tui`, `headless`, `electron`) start a local `@earendil-works/pi-env` daemon (`localDaemon()`) and bridge its binary framing protocol to the server over the authenticated `/env` (`ENV_PATH`) WebSocket via `bridgePiEnvSocket`. The server wraps the stream in `RemoteExecutionEnv`, routing tool calls (including native `listFiles`) through `EndpointRegistry` while keeping the workspace local to the client. This replaces the former `env.invoke` reverse RPC and `EnvMethodSchema`.

## Browser Authentication (`POST /auth/ws-ticket`)

Because browser `WebSocket` constructors cannot attach custom `Authorization` headers, `client-web` posts its Bearer token to `/auth/ws-ticket` (CORS-aware when `--cors-origin` is configured) and opens `/chord?ticket=<one-time-token>`.
