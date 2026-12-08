# @cloud-pi/client-electron

cloud-pi 的 Electron 壳。它通过 `cloud-pi://app/` 提供构建后的
`@cloud-pi/client-web`，并连接配置好的 `apps/server`。

```sh
npm run build -w @cloud-pi/client-web
npm run build -w @cloud-pi/client-electron
npm run start -w @cloud-pi/client-electron
```

安全姿态：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`，
严格校验 `cloud-pi://app/` 发送方，仅暴露狭窄的 `window.cloudPiDesktop` preload
桥；静态资源带 CSP 且路径限制在 dist 根目录内。

设置保存在 Electron `userData/settings.json`（原子写入，0600）：服务端 URL、token、
工作区、更新通道、语言、主题与窗口位置。品牌以 cloud-pi 为主，可选合作方环境变量
覆盖；不使用 DSH logo。打包使用 `electron-builder.config.mjs` 与 `resources/`
下的 cloud-pi 图标。
