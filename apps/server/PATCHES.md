# Implementation notes

This application is original cloud-pi code using published Chord, pi-ai, and
pi-durable 1.11.0. It is not vendored from p2 or opencode. Existing upstream
CodingTools and NodeExecutionEnv are used as npm dependencies.

- `chord/service.ts`: per-WebSocket principals and attachment ownership; socket
  closure releases only that connection's lease. Chord 1.11 uses a single
  method set per remote contract. Routing and attachment authorization still
  use the principal assigned to the authenticated connection.
- `runtime/binding-doc.ts`, `runtime/attachment.ts`, `runtime/manager.ts`:
  bounded operations, explicit cancellation, ordered model events, history
  pagination, SQLite `SessionDoc` (`workspaceId`, `location`, `capabilities`)
  and `ConversationBindingDoc` persistence, `multi-writer` concurrency with
  `role: "reader"` observers and `whenBusy` (`steer` / `followUp` / `reject`),
  and UI disconnect decoupling (pure server-side runs survive disconnect;
  client-hosted runs fail in-flight client work without falling back to
  `server:local`).
- `main.ts`, `runtime/attachment.ts`: diagnostics go to `<agentDir>/logs`; setting
  `CLOUD_PI_LOG_LLM=1` adds an opt-in JSONL record of every complete model request
  and terminal response, including compaction calls.
- `runtime/pi-env-bridge.ts`, `runtime/endpoint-registry.ts`, `http-server.ts`:
  authenticated `/env` binary WebSocket tunnel backed by `@earendil-works/pi-env`
  `Connection` and `RemoteExecutionEnv` for TUI/headless/Electron attachments.
- `runtime/manager.ts`, `runtime/attachment.ts`: browser (`web`) attachments
  use the server `models.yml` provider and a server-local `NodeExecutionEnv`;
  TUI, headless, and Electron attachments run local models (`model.invoke`) and
  local `@earendil-works/pi-env` daemons over `/env`.
- `http-server.ts`: serves `@cloud-pi/client-web` at `/ui/` with SPA fallback and
  issues one-time `/auth/ws-ticket` values for browser WebSocket upgrades.
- `agent/client-provider.ts`: stable client-qualified model identity, independent
  of ephemeral attachment IDs. Harness scheduling starts after provider attachment.
- `models/service.ts`, `models/providers.ts`: server-owned `<agentDir>/models.yml`
  and `<agentDir>/models.db` loading via `@cloud-pi/models` and `@cloud-pi/catalog`,
  lazy request-time credential resolution into `MutableModels`, and sanitized
  summaries for `/health` without colliding with `cloud-pi-client`.
- `instance.ts`: separate process lock and atomically published instance metadata;
  local authenticated process control remains independent of runtime bearer auth.
- `test/models-service.test.ts`, `test/roam-model.test.ts`,
  `test/attachment.test.ts`, `test/runtime-regressions.test.ts`, and
  `test/e2e.test.ts`: server models loading/lazy-auth/isolation, Roam-aligned
  `SessionDoc`/multi-writer/reader/disconnect semantics, `/env` `pi-env` tunnel
  routing, shell cancellation, connection ownership/disconnect, stream fences,
  paginated history, and actual cross-process hard-crash recovery of an
  unfinished generation.

## Session model selection

Only writers may initialize a session. An authorized writer can switch an idle session’s model through `conversation.setModel`. The server commits the session model and Harness configuration together and refreshes model leases without moving the workspace.
