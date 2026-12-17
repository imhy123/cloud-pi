# CLI & Scripts

## Workspace Scripts (Repository Root)

| Command | Description |
| --- | --- |
| `npm run build` | Build core packages, Web SPA, and Electron shell in dependency order |
| `npm run typecheck` | Typecheck all workspaces |
| `npm run test` | Run format exclusion tests, provenance tests, and all workspace test suites |
| `npm run test:dist` | Verify built distribution smoke tests across library packages |
| `npm run verify` | Run `typecheck`, `build`, `test`, and `test:dist` |
| `npm run format` | Format all non-verbatim files with Biome (2-space indent, 120 columns) |
| `npm run format:check` | Check formatting without writing files |
| `npm run docs:dev` | Start Rspress documentation dev server |
| `npm run docs:build` | Build static documentation site to `apps/docs/dist` |
| `npm run docs:preview` | Preview the built documentation site locally |

## Server CLI (`npm run server -- ...`)

Usage: `cloud-pi-server [start [options] | stop] [--agent-dir PATH]`

| Flag | Default | Description |
| --- | --- | --- |
| `--listen <host>` | `127.0.0.1` | Bind address |
| `--port <port>` | `10240` | HTTP + Chord WebSocket port |
| `--agent-dir <path>` | `~/.cloud-pi/agent` | Server data and logs directory |
| `-q`, `--quiet` | `false` | Disable `stderr` console log mirroring |
| `--serve-web` | `false` | Serve `@cloud-pi/client-web` bundle at `/ui/` |
| `--cors-origin <origins>` | *(none)* | Allowed CORS origins for externally hosted static Web UI |

## TUI Client CLI (`npm run client -- ...`)

| Flag | Default | Description |
| --- | --- | --- |
| `--host <url>` | `ws://127.0.0.1:10240` | Server WebSocket URL |
| `--proxy <url>` | *(unset)* | HTTP/HTTPS/SOCKS5 upstream proxy for `/chord` |
| `--language <lang>` | *(auto)* | Process language override (`en` \| `zh-CN`) |
| `--list-sessions` | `false` | Print sessions belonging to the current `clientId` and exit |
| `-c`, `--continue` | `false` | Attach to the most recent session for the current workspace |
| `-r`, `--resume <id>` | *(unset)* | Resume a specific conversation ID |
| `-v`, `--version` | `false` | Print client version and exit |

## Key Environment Variables

| Variable | Scope | Description |
| --- | --- | --- |
| `CLOUD_PI_SERVER_TOKEN` | Server / TUI | Shared Bearer authentication token |
| `CLOUD_PI_LISTEN` / `CLOUD_PI_PORT` | Server | Default listen host and port |
| `PI_CODING_AGENT_DIR` | Server | Override `<agentDir>` path |
| `CLOUD_PI_SERVE_WEB` / `CLOUD_PI_CORS_ORIGINS` | Server | Enable `/ui/` hosting and CORS origins |
| `CLOUD_PI_LOG_LLM` | Server | LLM exchange log verbosity (`off` \| `logical` \| `wire`) |
| `CLOUD_PI_UPSTREAM_PROXY` | TUI / Electron | Upstream proxy for Chord WebSocket connections |
| `CLOUD_PI_ELECTRON_DEVTOOLS` | Electron | Auto-open detached DevTools on launch (`1`/`true`) |
