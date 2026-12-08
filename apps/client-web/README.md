# @cloud-pi/client-web

React 19 + Vite single-page client for cloud-pi.

```sh
npm run dev -w @cloud-pi/client-web
npm run build -w @cloud-pi/client-web
```

The app connects to `apps/server`, gets a one-time `/auth/ws-ticket`, attaches as a
web client, and renders the shared `@cloud-pi/web-ui` shell. Server-side models and
tool execution come from the server agent's `models.yml`. The built `dist/` is served
at `/ui/`; `CLOUD_PI_WEB_DIST` overrides that path.
