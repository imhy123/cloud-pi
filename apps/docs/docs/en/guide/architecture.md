# Architecture

`cloud-pi` separates durable agent orchestration in the cloud from lightweight local execution and presentation on user devices.

## Split Authority Model

| Concern | Server (`@cloud-pi/server`) | Native Clients (`client-tui`, `client-electron`) | Browser Client (`client-web`) |
| --- | --- | --- | --- |
| Agent loop & scheduling | `pi-durable` Harness & SQLite | None | None |
| Model credentials & HTTP calls | `<agentDir>/models.yml` (used by `web`) | `~/.cloud-pi/client/models.yml` (via `model.invoke`) | Uses server models |
| Tool wrappers & durability | CodingTools (`read`, `write`, `edit`, `bash`) | Local `@earendil-works/pi-env` daemon over `/env` (`env.tunnel`) | Executes on `server:local` (`NodeExecutionEnv`) |
| Transport | HTTP + `/chord` + `/env` WebSockets | Outbound WS with Bearer auth | Ticket bootstrap (`/auth/ws-ticket`) + WS |

Because the Harness lives on the server, dropping a client connection or switching between TUI and Electron never interrupts the durable conversation state.

## Two-Tier Client Identity

- **`clientId` (`common.clientId`)**: Persistent UUID stored in `~/.cloud-pi/client/client.yml` (and in `localStorage` for browsers). Native clients share this file under `.client.yml.lock` so TUI and Electron share ownership of the same conversations.
- **`instanceId` (`${clientId}.${clientType}.${pid}`)**: Per-process runtime identifier sent during `hello` to distinguish simultaneous connections cleanly.
- **Network Peer Metadata**: WebSocket `remoteAddress:remotePort` is attached to Chord connection principals for diagnostics only and is never used as a durable key.

## Per-Conversation Isolation & Concurrency

The server's `AttachmentManager` manages concurrent client connections using per-conversation `ConversationSlot` tracking, Roam-aligned `SessionDoc` metadata (`workspaceId`, `location`, `capabilities`), and SQLite-persisted `ConversationBindingDoc` records:

- Multiple clients can attach concurrently to the same or separate conversations (`multi-writer` by default alongside `role: "reader"` observers and `whenBusy` modes `steer` / `followUp` / `reject`).
- Client-side models are installed under per-conversation virtual providers (`cloud-pi-client:conv:<id>`) and stay invisible to other attachments.
- `envFor(conversationId, cwd)` routes tool calls through `EndpointRegistry` to the bound `/env` `@earendil-works/pi-env` tunnel (or `server:local` `NodeExecutionEnv` for server-hosted runs).
- Disconnecting a `reader` or UI client on a pure server-side run does not abort the Harness; disconnecting a client hosting the active model or `pi-env` workspace fails in-flight client-bound work without silently falling back to `server:local`.

## Roadmap: Auth, ACL & Distributed Control Plane

`ConversationBindingDoc` already reserves `ownerUserId` and `acl` (`writers`, `readers`), and `listSessions` supports `clientIds` / `userId` filters. Future releases will layer user authentication and an upper directory / control-plane database above `clientId` to route authenticated users across multiple distributed `cloud-pi` server instances.
