# 移植说明

基线：DeepSeek Harness `dsh-v0.2.3-alpha.4`，
commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`。

## 保留 / 适配

- Electron 辅助模块：单实例所有权、Windows 标题栏高度、时长校验、设备诊断、
  启动错误格式化、托盘、后台提示、目录选择、文件操作、主题/全屏 preload。
- `main.ts`：BrowserWindow 启用 `contextIsolation: true`、`sandbox: true`、
  `nodeIntegration: false`，严格校验发送方；`cloud-pi://app/` 资源协议带根目录
  约束与 CSP；原生菜单/主题与 updater 接线；在共享客户端日志目录中使用 Electron 专用滚动日志前缀。
- `settings.ts`：userData JSON 校验与 `0600` 原子写入；保存服务端 URL、令牌、
  工作区、更新通道、语言、主题和窗口位置。
- `web-document.ts`：构建后的 `@cloud-pi/client-web` 静态资源、SPA 回退与 MIME。
- `ipc.ts` / `preload-app.ts`：狭窄的 `window.cloudPiDesktop` 桥；不暴露原始
  `ipcRenderer`。
- `updates.ts`：由 `BrandConfig.updateFeed` 解析通道/feed 并配置 electron-updater。
- `runtime.ts`：主进程 Chord 客户端（`/chord`）负责本地模型流式推理
  （`model.invoke`），并通过 `bridgePiEnvSocket` 将本地 `@earendil-works/pi-env`
  守护进程（`localDaemon()`）桥接至 `/env`。`tsdown.config.ts` 将
  `@earendil-works/pi-env` 保持为外部依赖（`neverBundle`），
  `electron-builder.config.mjs` 通过 `asarUnpack` 解包以支持打包后拉起预编译守护进程。

## 有意差异

- 不包含 DSH/Cordis host process、project manager、账号、welcome、遥测、
  mandatory-policy、shared-texture、operation-history、command-manager、
  browser-guest、原生 FFI、LibreOfficeKit 或 CUA 模块。
- cloud-pi 连接配置好的 `apps/server`，默认不启动本地后端。
- 品牌/产品身份来自 cloud-pi 与可选合作方环境变量；不复制 DSH logo 或
  welcome 图形。
- 更新对话框为最小 cloud-pi shell，不移植 DSH 强制更新流程。

## 验证

`npm run typecheck -w @cloud-pi/client-electron`、`npm run test -w
@cloud-pi/client-electron`、`npm run build -w @cloud-pi/client-electron`
覆盖 shell。实际打开 Electron 窗口需要图形会话和已安装的 Electron 运行时；
打包使用 `electron-builder.config.mjs`。
服务端的 `test/runtime-regressions.test.ts` 通过 Chord 验证 Electron 模型回复的
序号，包括首个模型事件发出前的失败路径。

## 会话模型选择

Electron 通过 `conversation.setModel` 切换模型，保留运行时连接和工作区隧道。
