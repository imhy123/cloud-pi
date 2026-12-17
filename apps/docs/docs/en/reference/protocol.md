# Protocol

`@cloud-pi/protocol` defines the versioned (`PROTOCOL_VERSION = 1`), peer-symmetric `command` / `reply` contract transported over Chord (`/chord`).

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
- `role`: optional `"writer"` | `"reader"` (currently enforced as exclusive writer)
- `commands`: `{ accepts, emits }` capability declaration
- `tools`: declared tool list (empty for `web`)
- `models` / `activeModel`: local client models (omitted by `web`)

## Core Commands

| Command | Direction | Streaming | Purpose |
| --- | --- | --- | --- |
| `hello` | Client → Server | No | Authenticate, negotiate capabilities, attach or create session |
| `conversation.submit` | Client → Server | No | Submit user input or slash control |
| `conversation.abort` | Client → Server | No | Abort active generation and tools |
| `conversation.history` | Client → Server | No | Page historical transcript entries |
| `conversation.listSessions` | Client → Server | No | List sessions filtered by `clientId` / `clientIds` / `userId` |
| `conversation.newSession` | Client → Server | No | Open a fresh conversation on the server |
| `conversation.resumeSession` | Client → Server | No | Switch the attachment lease to an existing conversation |
| `conversation.selectModel` | Client → Server | No | Change active model selection |
| `model.invoke` | Server → Client | Yes | Reverse RPC to stream a client-local model response |
| `env.invoke` | Server → Client | Yes | Reverse RPC to run filesystem/shell operations on the client |

## Remote Environment Methods (`env.invoke`)

`EnvMethodSchema` covers `absolutePath`, `joinPath`, `readTextFile`, `openTextLineReader`, `readTextLines`, `readBinaryFile`, `openBinaryReader`, `writeFile`, `appendFile`, `truncateFile`, `flushFile`, `flushDir`, `renameFile`, `fileInfo`, `listDir`, `listFiles`, `openDirReader`, `canonicalPath`, `exists`, `createDir`, `remove`, `createTempDir`, `createTempFile`, `cleanup`, `exec`, and reader handle methods (`reader.*`, `lineReader.*`, `dirReader.*`).

## Browser Authentication (`POST /auth/ws-ticket`)

Because browser `WebSocket` constructors cannot attach custom `Authorization` headers, `client-web` posts its Bearer token to `/auth/ws-ticket` (CORS-aware when `--cors-origin` is configured) and opens `/chord?ticket=<one-time-token>`.
