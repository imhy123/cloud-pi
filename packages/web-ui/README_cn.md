# @cloud-pi/web-ui

cloud-pi Web 与 Electron 客户端共享的 React 19 UI 与协议适配层。

- `@cloud-pi/web-ui/primitives`：基于 `--dsw-*` 设计令牌移植的 DSH React 基础组件。
- `@cloud-pi/web-ui/store`：无依赖的可观察 snapshot store。
- `@cloud-pi/web-ui/adapter`：浏览器 Chord 传输、会话 store、聊天投影、
  品牌/主题/i18n Provider 与连接配置持久化。
- `@cloud-pi/web-ui`：`AppProviders`、`WorkspaceShell` 及组合后的侧栏、会话界面。

```tsx
import { AppProviders, WorkspaceShell, loadWebConfig } from "@cloud-pi/web-ui";
```

浏览器（`web`）会话以 `clientType: "web"` 附加，在 `apps/server` 运行模型与工具，并通过
`POST /auth/ws-ticket` 获取一次性 Chord ticket（支持 CORS 跨域静态 SPA 部署）。
Electron 客户端在主进程通过 `~/.cloud-pi/client/models.yml` 运行本地模型与工具。

参见 [PATCHES_cn.md](./PATCHES_cn.md)、[SOURCES.json](./SOURCES.json)、
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
