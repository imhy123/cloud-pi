# Port notes

Baseline: DeepSeek Harness `dsh-v0.2.3-alpha.4`,
commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`.

## Retained / adapted

- Electron helpers: single-instance ownership, Windows titlebar height, duration
  validation, device diagnostics, startup error formatting, tray, background
  notice, directory picker, file actions, theme/fullscreen preloads.
- `main.ts`: BrowserWindow with `contextIsolation: true`, `sandbox: true`,
  `nodeIntegration: false`, strict sender validation, `cloud-pi://app/` asset
  protocol with root containment and CSP, native menu/theme, updater wiring,
  and an Electron-specific prefix for rotating diagnostics in the shared client log directory.
- `settings.ts`: validated userData JSON with atomic `0600` writes; server URL,
  token, workspace, channel, locale, theme, and window bounds.
- `web-document.ts`: static asset + SPA fallback and MIME lookup for the built
  `@cloud-pi/client-web` distribution.
- `ipc.ts` / `preload-app.ts`: narrow `window.cloudPiDesktop` bridge; raw
  `ipcRenderer` is never exposed.
- `updates.ts`: channel/feed resolution from `BrandConfig.updateFeed` and
  electron-updater configuration.
- `runtime.ts`: main-process Chord client (`/chord`) for local model streaming
  (`model.invoke`) and local `@earendil-works/pi-env` daemon (`localDaemon()`)
  bridged over `/env` (`bridgePiEnvSocket`). `tsdown.config.ts` keeps
  `@earendil-works/pi-env` external (`neverBundle`) and
  `electron-builder.config.mjs` unpacks it via `asarUnpack` so the precompiled
  daemon binary can spawn from packaged builds.

## Intentional deviations

- No DSH/Cordis host process, project manager, account, welcome, telemetry,
  mandatory-policy, shared-texture, operation-history, command-manager,
  browser-guest, native FFI, LibreOfficeKit, or CUA modules.
- Cloud-pi connects to a configured `apps/server`; it does not spawn a local
  backend by default.
- Brand/product identity comes from cloud-pi and optional partner environment
  values; no DSH logos or welcome art are copied.
- Update dialog assets are a minimal cloud-pi shell, not the DSH mandatory-update
  flow.

## Verification

`npm run typecheck -w @cloud-pi/client-electron`, `npm run test -w
@cloud-pi/client-electron`, and `npm run build -w @cloud-pi/client-electron`
cover the shell. Launching an Electron window requires a graphical session and
an installed Electron runtime; packaging uses `electron-builder.config.mjs`.
The server's `test/runtime-regressions.test.ts` exercises Electron model reply
sequencing over Chord, including a failure before the first model event.

## Session model selection

Electron uses `conversation.setModel` to switch models without reconnecting the runtime or reopening the workspace tunnel.
