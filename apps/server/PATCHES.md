# Implementation notes

This application is original cloud-pi code using published Chord, pi-ai, and
pi-durable 1.10.0. It is not vendored from p2 or opencode. Existing upstream
CodingTools and NodeExecutionEnv are used as npm dependencies.

- `chord/service.ts`: per-WebSocket principals and attachment ownership; socket
  closure releases only that connection's lease. Chord 1.10 uses a single
  method set per remote contract. Routing and attachment authorization still
  use the principal assigned to the authenticated connection.
- `runtime/attachment.ts`, `runtime/manager.ts`: bounded operations, explicit
  cancellation, ordered model events, history pagination, and persistent client binding.
- `main.ts`, `runtime/attachment.ts`: diagnostics go to `<agentDir>/logs`; setting
  `CLOUD_PI_LOG_LLM=1` adds an opt-in JSONL record of every complete model request
  and terminal response, including compaction calls.
- `runtime/remote-env.ts`: cancellation-aware remote filesystem/process methods for
  TUI/headless attachments.
- `runtime/manager.ts`, `runtime/attachment.ts`: web/Electron attachments use the
  server `models.yml` provider and a server-local `NodeExecutionEnv`; TUI/headless
  attachments keep client-side model/tool execution.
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
- `test/models-service.test.ts`, `test/runtime-regressions.test.ts`, and
  `test/e2e.test.ts`: server models loading/lazy-auth/isolation, shell cancellation,
  connection ownership/disconnect, stream fences, paginated history, and actual
  cross-process hard-crash recovery of an unfinished generation.
