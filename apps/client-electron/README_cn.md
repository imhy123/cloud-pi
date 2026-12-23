# @cloud-pi/client-electron

cloud-pi 的 Electron 客户端外壳。

- **主进程**持有到 `@cloud-pi/server` 的 Chord WebSocket 连接（`/chord`）与鉴权二进制 `/env` 隧道，加载与 `client-tui` 共用的 `~/.cloud-pi/client/models.yml`，并在本地执行模型推理（`model.invoke`）与基于 `@earendil-works/pi-env` 的本地工作区工具（`env.tunnel`）。
- **沙箱渲染进程**通过自定义协议 `cloud-pi://app/` 加载本地打包好的 `@cloud-pi/client-web` 资源（不依赖服务端的 `/ui/` 或 CORS），所有会话状态与操作均通过 `window.cloudPiElectron` IPC 与主进程通信。

## 构建与启动

```sh
npm run build -w @cloud-pi/client-web
npm run build -w @cloud-pi/client-electron
npm run client:electron
```

## 客户端目录文件（`~/.cloud-pi/client`）

| 文件 | 说明 |
| --- | --- |
| `models.yml` / `models.db` | 本地模型 provider 配置与目录缓存（与 `client-tui` 共用）。 |
| `client.yml` | 多端共享 YAML 配置（含 `common.clientId`、`common.language`、`common.serverUrl`、`common.proxy` 及 `tui`/`electron` 段）。 |
| `client.electron.yml` | 可选 Electron 专属覆盖配置（同名路径优先级高于 `client.yml`）。 |
| `logs/cloud-pi-electron.<DATE>.<PID>.log` | 主进程滚动运行日志。 |

## 启动环境变量

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CLOUD_PI_WEB_DIST` | `apps/client-web/dist`（开发）/ `resources/app`（打包） | 自定义 `cloud-pi://app/` 加载的本地 Web 产物目录。 |
| `CLOUD_PI_ELECTRON_DEVTOOLS` | `0` | 设为 `1`/`true` 可在窗口显示时自动弹出独立 DevTools。 |
| `CLOUD_PI_PARTNER_NAME` | *(未设置)* | 在 `cloud-pi` 主品牌基础上附加的合作方名称。 |
| `CLOUD_PI_APP_ID` | `com.cloud-pi.app` | 自定义应用 ID / AppUserModelID。 |
| `CLOUD_PI_UPDATE_FEED` | *(未设置)* | 自定义 `electron-updater` 更新源 URL。 |
| `CLOUD_PI_UPSTREAM_PROXY` | *(未设置)* | 连接 `apps/server` 的 `/chord` 与 `/env` WebSocket 代理地址，支持 `http://`、`https://`、`socks5://`、`socks5h://`（可在 `client.yml` / `client.electron.yml` 中配置 `common.proxy` 或 `electron.proxy` 覆盖）。 |
| `CLOUD_PI_LOG_LEVEL` | `debug` | 主进程文件日志级别（`error` \| `warn` \| `info` \| `debug`）。 |

## 调试与开发者工具

1. **渲染进程 DevTools（排查 UI / React / IPC）**
   - 菜单栏点击 **View → Toggle Developer Tools**（macOS 快捷键 `Cmd+Option+I`，Windows/Linux 快捷键 `Ctrl+Shift+I`）。
   - 或启动时自动弹出独立调试窗口：
     ```sh
     CLOUD_PI_ELECTRON_DEVTOOLS=1 npm run client:electron
     ```
2. **主进程 Node.js 调试器（排查 Chord / 本地模型 / 本地工具）**
   ```sh
   npx electron --inspect=9229 apps/client-electron
   # 如需在首行断住：
   npx electron --inspect-brk=9229 apps/client-electron
   ```
   随后在 Chrome/Edge 打开 `chrome://inspect` 或使用 VS Code 的 “Attach to Node Process” 附加调试。
3. **查看运行日志**
   直接查看 `~/.cloud-pi/client/logs/cloud-pi-electron.*.log`。

参见 [PATCHES_cn.md](./PATCHES_cn.md)、[SOURCES.json](./SOURCES.json)、[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
