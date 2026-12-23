# @cloud-pi/server

Cloud-pi durable agent server exposing authenticated Chord RPC (`/chord`), binary `@earendil-works/pi-env` workspace tunneling (`/env`), health checks (`/health`), browser WebSocket ticket bootstrap (`/auth/ws-ticket`), and optional static Web UI hosting (`/ui/`).

## Upgrading from pi-durable 1.7.0

Stop the server and back up the entire agent directory, including `server.sqlite`.
On first open, pi-durable migrates SQLite data to schema v3. To roll back, stop
the server and restore the pre-upgrade backup.

The Chord link protocol moves from v2 to v5 and requires matching peers.
Update the server, TUI, headless, Electron and Web builds together and reload
open browser tabs. The cloud-pi envelope stays at version 1. As of `1.11.0`,
native clients tunnel workspace execution via `@earendil-works/pi-env` over
`/env` (`env.tunnel`), replacing the earlier `env.invoke` (`flushDir`) path.

## Quick start

```sh
export CLOUD_PI_SERVER_TOKEN="choose-a-dev-token"
npm run server -- start
```

Stop a running local instance:

```sh
npm run server -- stop
```

## CLI options

Usage:

```sh
cloud-pi-server [start [options] | stop] [--agent-dir PATH]
```

| Flag | Default | Description |
| --- | --- | --- |
| `--listen <host>` | `127.0.0.1` | Bind address (`0.0.0.0` for LAN/remote access). |
| `--port <port>` | `10240` | HTTP + Chord WebSocket listening port (`1-65535`). |
| `--agent-dir <path>` | `~/.cloud-pi/agent` | Server data directory (`server.sqlite`, `models.yml`, `logs/`). Session metadata and bindings live in `server.sqlite`. Applies to both `start` and `stop`. |
| `-q`, `--quiet` | `false` | Disable structured console log mirroring on `stderr` (rotating file logging stays enabled). |
| `--serve-web` | `false` | Opt-in: serve the built `@cloud-pi/client-web` SPA bundle at `/ui/`. |
| `--cors-origin <origins>` | *(none)* | Comma-separated allowed CORS origins (or `*`) for externally hosted static Web SPAs. Repeatable. |

## Environment variables

### Core & HTTP / Web

| Variable | Default | Description |
| --- | --- | --- |
| `CLOUD_PI_SERVER_TOKEN` | *(required)* | Bearer token authenticating Chord upgrades and `POST /auth/ws-ticket`. |
| `CLOUD_PI_LISTEN` | `127.0.0.1` | Default bind host (overridden by `--listen`). |
| `CLOUD_PI_PORT` | `10240` | Default port (overridden by `--port`). |
| `PI_CODING_AGENT_DIR` | `~/.cloud-pi/agent` | Default agent directory (overridden by `--agent-dir`). |
| `CLOUD_PI_SERVE_WEB` | `0` | Set `1`/`true` to serve static Web UI at `/ui/`. |
| `CLOUD_PI_WEB_DIST` | `apps/client-web/dist` | Custom directory containing the built Web SPA when `--serve-web` is enabled. |
| `CLOUD_PI_CORS_ORIGINS` | *(empty)* | Comma-separated allowed CORS origins for cross-origin static Web SPAs (e.g. `https://web.example.com,http://localhost:5173`). |

### Runtime & LLM logging

All logs are written under `<agentDir>/logs/`.

| Variable | Default | Description |
| --- | --- | --- |
| `CLOUD_PI_LOG_LEVEL` | `debug` | Rotating file log level (`error` \| `warn` \| `info` \| `debug`). |
| `CLOUD_PI_LOG_CONSOLE` | `1` | Mirror structured logs to `stderr` (`0`/`false` disables, same as `--quiet`). |
| `CLOUD_PI_LOG_CONSOLE_LEVEL` | `info` | Console log level (`error` \| `warn` \| `info` \| `debug`). |
| `CLOUD_PI_LOG_FORMAT` | `pretty` (TTY) / `json` (pipe) | Console log format (`pretty` \| `json`). |
| `CLOUD_PI_LOG_LLM` | `off` | Server-side LLM JSONL recording (`off` \| `logical` \| `wire`). In `wire` mode, client-tunneled models also send back pre-sanitized HTTP wire traces. |
| `CLOUD_PI_LOG_LLM_CONVERSATION` | *(all)* | Optional conversation ID filter for LLM exchange logs. |
| `CLOUD_PI_LOG_LLM_MAX_MB` | `20` | Max size per rotating LLM log file in MiB. |
| `CLOUD_PI_LOG_LLM_MAX_FILES` | `5` | Maximum retained rotating LLM log files. |

## Common startup recipes

### 1. Backend for TUI and Electron clients
TUI and Electron connect directly to `/chord` and `/env` over Node `ws` with `Authorization: Bearer` — **no `--serve-web` or `--cors-origin` is needed**:

```sh
CLOUD_PI_LOG_LLM=wire CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start
```

### 2. Server with built-in Web UI at `/ui/`

```sh
npm run build -w @cloud-pi/client-web
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --serve-web
# Open http://127.0.0.1:10240/ui/
```

### 3. Server with externally hosted static Web UI (or local Vite dev)

```sh
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --cors-origin "http://localhost:5173"
```
