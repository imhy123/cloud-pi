# Server

`@cloud-pi/server` hosts the `pi-durable` Harness, SQLite persistence (`<agentDir>/server.sqlite`), authenticated `/chord` WebSocket RPC, binary `/env` tunneling for `@earendil-works/pi-env`, `/health`, `/auth/ws-ticket`, and optional static Web UI hosting at `/ui/`.

## Running the Server

```sh
export CLOUD_PI_SERVER_TOKEN="choose-a-dev-token"
npm run server -- start
```

Stop a running instance cleanly:

```sh
npm run server -- stop
```

Only one server instance may own a given `--agent-dir` at a time.

## Deployment Modes

### 1. Native Clients Only (TUI / Electron)

TUI and Electron connect directly to `/chord` over Node `ws` with `Authorization: Bearer`:

```sh
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start
```

### 2. Built-in Web UI Hosting (`/ui/`)

```sh
npm run build -w @cloud-pi/client-web
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --serve-web
```

### 3. External Static Web UI (CORS)

When hosting `apps/client-web/dist` externally (such as on Cloudflare Pages or a local Vite dev server):

```sh
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --cors-origin "https://your-web.example.com"
```

## Runtime & LLM Exchange Logging

All server logs are written under `<agentDir>/logs/`. Enable JSONL LLM request/response recording with `CLOUD_PI_LOG_LLM`:

- `off` (default): disabled.
- `logical`: records logical model messages, responses, and usage.
- `wire`: records full pre-sanitized HTTP wire payloads (including wire traces sent back by client-tunneled models).

Optional filters and rotation controls: `CLOUD_PI_LOG_LLM_CONVERSATION`, `CLOUD_PI_LOG_LLM_MAX_MB` (default `20`), and `CLOUD_PI_LOG_LLM_MAX_FILES` (default `5`).

## Upgrading from `pi-durable` 1.7.0 to 1.11.0

1. Stop the server and back up the entire `<agentDir>` directory, including `server.sqlite`.
2. On first open, `pi-durable` migrates SQLite data automatically to schema v3.
3. Update server, TUI, Electron, and Web builds together because the Chord link protocol upgraded from v2 to v5.
4. As of `1.11.0`, native clients tunnel workspace execution via `@earendil-works/pi-env` over `/env` (`env.tunnel`), replacing the earlier `env.invoke` (`flushDir`) path.
