# Clients

`cloud-pi` ships three client shells over `@cloud-pi/protocol`: Terminal UI (`client-tui`), Electron (`client-electron`), and Browser SPA (`client-web` + `@cloud-pi/web-ui`).

## Shared Native Client Directory (`~/.cloud-pi/client`)

`client-tui` and `client-electron` share `~/.cloud-pi/client` under an exclusive cross-process file lock (`.client.yml.lock` + atomic rename):

| File | Purpose |
| --- | --- |
| `client.yml` | Shared YAML configuration (`common` section for `clientId`, `language`, `serverUrl`, `proxy`, plus `tui` and `electron` sections). |
| `client.tui.yml` | Optional TUI overrides that take precedence over matching YAML paths in `client.yml`. |
| `client.electron.yml` | Optional Electron overrides that take precedence over matching YAML paths in `client.yml`. |
| `models.yml` / `models.db` | Shared model provider config and SQLite catalog cache. |
| `logs/` | Rotating per-client diagnostic logs (`cloud-pi-tui.<DATE>.<PID>.log`, `cloud-pi-electron.<DATE>.<PID>.log`). |

## Client Capabilities by Type

### Terminal UI (`@cloud-pi/client-tui`)

- Pure TypeScript TUI (`@cloud-pi/tui`, ported from oh-my-pi v18.18.7 + pi v1.5.2 text/key engines) running on plain Node.js.
- Merges `tool_call` and `tool_result` entries into unified `framedToolCard` blocks with `Ctrl+O` expand/collapse.
- Built-in slash commands: `/clear`, `/abort`, `/quit`, `/settings`.

### Electron (`@cloud-pi/client-electron`)

- Main process owns the Chord WebSocket (`/chord`), `models.yml`, local model inference (`model.invoke`), and local workspace tools via `@earendil-works/pi-env` over `/env` (`env.tunnel`).
- Sandboxed renderer serves the local `@cloud-pi/client-web` bundle over `cloud-pi://app/` (no server `/ui/` or CORS required) and bridges via `window.cloudPiElectron`.
- Open DevTools from **View → Toggle Developer Tools**, or launch with:

```sh
CLOUD_PI_ELECTRON_DEVTOOLS=1 npm run client:electron
npx electron --inspect=9229 apps/client-electron
```

### Web SPA (`@cloud-pi/client-web` / `@cloud-pi/web-ui`)

- Can be served by the server (`--serve-web` at `/ui/`) or deployed statically on any CDN/host with `--cors-origin`.
- Supports URL query/hash direct-connect parameters (`server`, `host`, `port`, `tls`, `token`, `workspace`) and scrubs sensitive parameters from the address bar via `history.replaceState`.
- Persists browser config under the `cloud-pi` Web Storage namespace (`cloud-pi:client` in `localStorage`, session token in `sessionStorage`).

## Upstream WebSocket Proxy

Both `client-tui` and `client-electron` support routing the `/chord` and `/env` WebSockets through HTTP, HTTPS, or SOCKS5 proxies:

- **Explicit configuration**: `common.proxy`, `tui.proxy`, or `electron.proxy` in `client.yml` / `client.<type>.yml`.
- **CLI / Environment**: `--proxy <url>` (TUI) or `CLOUD_PI_UPSTREAM_PROXY=<url>` (e.g. `http://127.0.0.1:7890`, `socks5h://127.0.0.1:1080`).
