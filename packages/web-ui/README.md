# @cloud-pi/web-ui

Shared React 19 UI and protocol adapter for the cloud-pi web and Electron clients.

- `@cloud-pi/web-ui/primitives`: ported DSH React primitives over `--dsw-*` design tokens.
- `@cloud-pi/web-ui/store`: dependency-free observable snapshot store.
- `@cloud-pi/web-ui/adapter`: browser Chord transport, session store, chat projector,
  brand/theme/i18n providers, and persisted connection config.
- `@cloud-pi/web-ui`: `AppProviders`, `WorkspaceShell`, and the composed sidebar/conversation surfaces.

```tsx
import { AppProviders, WorkspaceShell, loadWebConfig } from "@cloud-pi/web-ui";
```

Browser (`web`) sessions attach as `clientType: "web"` using server-side models and
tools, obtaining a one-time Chord ticket from `POST /auth/ws-ticket` (with optional
CORS for standalone static SPA deployments). Electron runs local models and tools in
its main process via `~/.cloud-pi/client/models.yml`.

See [PATCHES.md](./PATCHES.md), [SOURCES.json](./SOURCES.json), and
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
