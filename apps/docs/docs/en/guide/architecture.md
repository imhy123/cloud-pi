# Architecture

`cloud-pi` separates durable agent orchestration in the cloud from lightweight local execution and presentation on user devices.

## Split Authority Model

| Concern | Server (`@cloud-pi/server`) | Native Clients (`client-tui`, `client-electron`) | Browser Client (`client-web`) |
| --- | --- | --- | --- |
| Agent loop & scheduling | `pi-durable` Harness & SQLite | None | None |
| Model credentials & HTTP calls | `<agentDir>/models.yml` (used by `web`) | `~/.cloud-pi/client/models.yml` (via `model.invoke`) | Uses server models |
| Tool wrappers & durability | CodingTools (`read`, `write`, `edit`, `bash`) | Executes locally via `env.invoke` (`NodeExecutionEnv`) | Executes on server workspace |
| Transport | HTTP + `/chord` WebSocket | Outbound WS with Bearer auth | Ticket bootstrap (`/auth/ws-ticket`) + WS |

Because the Harness lives on the server, dropping a client connection or switching between TUI and Electron never interrupts the durable conversation state.

## Two-Tier Client Identity

- **`clientId` (`common.clientId`)**: Persistent UUID stored in `~/.cloud-pi/client/client.yml` (and in `localStorage` for browsers). Native clients share this file under `.client.yml.lock` so TUI and Electron share ownership of the same conversations.
- **`instanceId` (`${clientId}.${clientType}.${pid}`)**: Per-process runtime identifier sent during `hello` to distinguish simultaneous connections cleanly.
- **Network Peer Metadata**: WebSocket `remoteAddress:remotePort` is attached to Chord connection principals for diagnostics only and is never used as a durable key.

## Per-Conversation Isolation & Concurrency

The server's `AttachmentManager` manages concurrent client connections using per-conversation `ConversationSlot` tracking and SQLite-persisted `ConversationBindingDoc` records:

- Different clients can attach to and drive separate conversations concurrently on the same server.
- Each active conversation currently enforces an `exclusive` active writer while reserving `writers` and `readers` sets for future `single-writer-multi-reader` and `multi-writer` collaboration.
- Client-side models are installed under per-conversation virtual providers (`cloud-pi-client:conv:<id>`) and stay invisible to other attachments.
- `envFor(conversationId, cwd)` routes tool calls strictly to the attachment owning that conversation.

## Roadmap: Auth, ACL & Distributed Control Plane

`ConversationBindingDoc` already reserves `ownerUserId` and `acl` (`writers`, `readers`), and `listSessions` supports `clientIds` / `userId` filters. Future releases will layer user authentication and an upper directory / control-plane database above `clientId` to route authenticated users across multiple distributed `cloud-pi` server instances.
