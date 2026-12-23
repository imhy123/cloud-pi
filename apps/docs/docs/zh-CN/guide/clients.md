# 客户端

`cloud-pi` 基于 `@cloud-pi/protocol` 提供三套客户端形态：终端客户端（`client-tui`）、桌面客户端（`client-electron`）和浏览器 SPA（`client-web` + `@cloud-pi/web-ui`）。

## 共享本地客户端目录（`~/.cloud-pi/client`）

`client-tui` 与 `client-electron` 在跨进程文件锁（`.client.yml.lock` + 原子重命名）保护下共用 `~/.cloud-pi/client`：

| 文件 | 用途 |
| --- | --- |
| `client.yml` | 共享 YAML 配置（包含 `common` 段的 `clientId`、`language`、`serverUrl`、`proxy`，以及 `tui`、`electron` 段）。 |
| `client.tui.yml` | 可选的 TUI 专属覆盖文件，匹配到的 YAML 路径优先于 `client.yml`。 |
| `client.electron.yml` | 可选的 Electron 专属覆盖文件，匹配到的 YAML 路径优先于 `client.yml`。 |
| `models.yml` / `models.db` | 共享的模型 provider 配置与 SQLite 目录缓存。 |
| `logs/` | 按客户端类型与 PID 滚动写入的诊断日志（`cloud-pi-tui.<DATE>.<PID>.log`、`cloud-pi-electron.<DATE>.<PID>.log`）。 |

## 各客户端能力说明

### 终端客户端（`@cloud-pi/client-tui`）

- 基于纯 TypeScript `@cloud-pi/tui`（移植自 oh-my-pi v18.18.7 与 pi v1.5.2 文本/按键引擎），运行在纯 Node.js 上。
- 将 `tool_call` 与 `tool_result` 合并渲染为统一的 `framedToolCard` 卡片，支持 `Ctrl+O` 展开/折叠。
- 内置斜杠命令：`/clear`、`/abort`、`/quit`、`/settings`。

### Electron 客户端（`@cloud-pi/client-electron`）

- 主进程负责 Chord WebSocket 连接（`/chord`）、`models.yml` 加载、本地模型推理（`model.invoke`）与经由 `/env`（`env.tunnel`）运行的本地 `@earendil-works/pi-env` 工作区工具。
- 沙箱渲染进程通过自定义协议 `cloud-pi://app/` 加载内置 `@cloud-pi/client-web` 静态包（不依赖服务端 `/ui/` 与 CORS），并通过 `window.cloudPiElectron` IPC 与主进程通信。
- 调试面板可从菜单 **View → Toggle Developer Tools** 打开，或按如下方式启动调试：

```sh
CLOUD_PI_ELECTRON_DEVTOOLS=1 npm run client:electron
npx electron --inspect=9229 apps/client-electron
```

### Web 浏览器端（`@cloud-pi/client-web` / `@cloud-pi/web-ui`）

- 既可通过服务端 `--serve-web` 在 `/ui/` 托管，也可以编译后静态部署到任意 CDN 并配合服务端 `--cors-origin` 跨域接入。
- 支持通过 URL query/hash 参数（`server`、`host`、`port`、`tls`、`token`、`workspace`）直连，并通过 `history.replaceState` 自动清理地址栏敏感参数。
- 配置持久化在 `cloud-pi` Web Storage 命名空间下（`localStorage` 存 `cloud-pi:client`，`sessionStorage` 暂存会话 token）。

## 上游 WebSocket 代理

`client-tui` 与 `client-electron` 均支持通过 HTTP、HTTPS 或 SOCKS5 代理连接服务端 `/chord` 与 `/env`：

- **显式配置**：在 `client.yml` / `client.<type>.yml` 中设置 `common.proxy`、`tui.proxy` 或 `electron.proxy`。
- **命令行 / 环境变量**：`--proxy <url>`（TUI）或 `CLOUD_PI_UPSTREAM_PROXY=<url>`（例如 `http://127.0.0.1:7890`、`socks5h://127.0.0.1:1080`）。
