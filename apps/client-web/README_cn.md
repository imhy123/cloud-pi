# @cloud-pi/client-web

cloud-pi 的 React 19 + Vite 单页客户端。

```sh
npm run dev -w @cloud-pi/client-web
npm run build -w @cloud-pi/client-web
```

应用连接 `apps/server`，通过一次性 `/auth/ws-ticket` 获取 ticket，以 web client
附加，并渲染共享的 `@cloud-pi/web-ui`。服务端模型与工具执行来自服务端 agent 的
`models.yml`。构建后的 `dist/` 在 `/ui/` 提供；可用 `CLOUD_PI_WEB_DIST` 覆盖路径。
