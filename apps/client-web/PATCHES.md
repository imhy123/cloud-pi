# Port notes

Baseline: DeepSeek Harness `dsh-v0.2.3-alpha.4`,
commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`.

This is a standard React 19 + Vite single-page application, not a Cordis loader
shell.

## Retained / adapted

- `katex-fonts.ts`: WOFF2-only KaTeX stylesheet transform.
- `index.html`: cloud-pi title, favicon, and manifest; no DSH boot manifest.
- `src/vite-env.d.ts`: standard Vite types.
- `src/main.tsx`, `src/App.tsx`: new `createRoot` entry mounting
  `@cloud-pi/web-ui` with the Electron preload brand when present.
- `vite.config.ts`: new config with `base: "./"`, React plugin, KaTeX font
  filtering, and katex/shiki/markdown vendor chunks. DSH reject-standalone-serve,
  boot-manifest, preview-page, and product-isolation plugins are excluded.

## Protocol integration

The app connects to `apps/server` directly. It fetches a one-time Chord ticket
from `POST /auth/ws-ticket`, opens `/chord?ticket=…`, lists sessions, attaches as
`clientType: "web"` with a server-configured model, and streams committed/live
conversation messages. Web sessions are executed by the server (models and tools);
the browser does not receive model/env execution commands.

## Packaging

`npm run build -w @cloud-pi/client-web` emits `dist/`, which `apps/server`
serves at `/ui/` and the Electron shell serves over `cloud-pi://app/`.
