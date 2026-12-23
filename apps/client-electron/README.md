# @cloud-pi/client-electron

Electron client shell for cloud-pi.

- The **main process** owns the Chord WebSocket connection (`/chord`) and authenticated binary `/env` tunnel to `@cloud-pi/server`, loads shared `~/.cloud-pi/client/models.yml`, and executes local models (`model.invoke`) and local workspace tools via `@earendil-works/pi-env` (`env.tunnel`) — matching `client-tui`.
- The **sandboxed renderer** loads the local `@cloud-pi/client-web` bundle over `cloud-pi://app/` (never requiring the server's `/ui/` endpoint or CORS) and communicates with the main process exclusively through `window.cloudPiElectron` IPC.

## Build & Run

```sh
npm run build -w @cloud-pi/client-web
npm run build -w @cloud-pi/client-electron
npm run client:electron
```

## Shared Client Files (`~/.cloud-pi/client`)

| File | Description |
| --- | --- |
| `models.yml` / `models.db` | Shared model provider configuration & catalog cache (shared with `client-tui`). |
| `client.yml` | Shared multi-client YAML configuration (`common.clientId`, `common.language`, `common.serverUrl`, `common.proxy`, plus `tui` & `electron` sections). |
| `client.electron.yml` | Optional Electron-only YAML overrides (higher priority than `client.yml` for matching paths). |
| `logs/cloud-pi-electron.<DATE>.<PID>.log` | Rotating main-process runtime logs (`console: false`). |

## Startup Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `CLOUD_PI_WEB_DIST` | `apps/client-web/dist` (dev) / `resources/app` (packaged) | Override the local web bundle directory served on `cloud-pi://app/`. |
| `CLOUD_PI_ELECTRON_DEVTOOLS` | `0` | Set `1`/`true` to automatically open detached Chromium DevTools when the window appears. |
| `CLOUD_PI_PARTNER_NAME` | *(unset)* | Additive partner co-branding name alongside `cloud-pi`. |
| `CLOUD_PI_APP_ID` | `com.cloud-pi.app` | Application bundle / AppUserModelID override. |
| `CLOUD_PI_UPDATE_FEED` | *(unset)* | Generic `electron-updater` feed URL override. |
| `CLOUD_PI_UPSTREAM_PROXY` | *(unset)* | HTTP, HTTPS, or SOCKS5 proxy URL for the `/chord` and `/env` WebSocket connections to `apps/server` (e.g. `http://127.0.0.1:7890`, `socks5h://127.0.0.1:1080`). Overridden by `common.proxy` / `electron.proxy` in `client.yml` or `client.electron.yml`. |
| `CLOUD_PI_LOG_LEVEL` | `debug` | Main-process file log verbosity (`error` \| `warn` \| `info` \| `debug`). |

## Debugging & DevTools

1. **Renderer DevTools (UI / React / IPC)**
   - From the app menu: **View → Toggle Developer Tools** (`Cmd+Option+I` on macOS, `Ctrl+Shift+I` on Windows/Linux).
   - Or auto-open detached DevTools on startup:
     ```sh
     CLOUD_PI_ELECTRON_DEVTOOLS=1 npm run client:electron
     ```
2. **Main-process Node.js Inspector (Chord / local models / local tools)**
   ```sh
   npx electron --inspect=9229 apps/client-electron
   # Or pause on the first line:
   npx electron --inspect-brk=9229 apps/client-electron
   ```
   Then attach via `chrome://inspect` in Chrome/Edge or VS Code's "Attach to Node Process".
3. **Runtime logs**
   Tail `~/.cloud-pi/client/logs/cloud-pi-electron.*.log` for main-process connection, model, and tool diagnostics.

See [PATCHES.md](./PATCHES.md), [SOURCES.json](./SOURCES.json), and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
