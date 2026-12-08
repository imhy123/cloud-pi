# @cloud-pi/client-electron

Electron shell for cloud-pi. It serves the built `@cloud-pi/client-web` over
`cloud-pi://app/` and connects to a configured `apps/server`.

```sh
npm run build -w @cloud-pi/client-web
npm run build -w @cloud-pi/client-electron
npm run start -w @cloud-pi/client-electron
```

Security: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`,
strict `cloud-pi://app/` sender validation, a narrow `window.cloudPiDesktop`
preload bridge, CSP on served assets, and root-contained static paths.

Settings live in Electron `userData/settings.json` (atomic, mode 0600): server URL,
token, workspace, update channel, locale, theme, and window bounds. Branding is
cloud-pi primary with optional partner environment overrides; no DSH logos are used.
Packaging uses `electron-builder.config.mjs` and `resources/` cloud-pi icons.
