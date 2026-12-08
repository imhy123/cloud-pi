# 移植说明

基线：DeepSeek Harness `dsh-v0.2.3-alpha.4`，
commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`。

本应用是标准 React 19 + Vite 单页应用，不使用 Cordis loader shell。

## 保留 / 适配

- `katex-fonts.ts`：KaTeX 样式表的 WOFF2 过滤。
- `index.html`：cloud-pi 标题、favicon 与 manifest；无 DSH boot manifest。
- `src/vite-env.d.ts`：标准 Vite 类型。
- `src/main.tsx`、`src/App.tsx`：新的 `createRoot` 入口，挂载
  `@cloud-pi/web-ui`，Electron 下读取 preload 品牌信息。
- `vite.config.ts`：新配置，`base: "./"`、React 插件、KaTeX 字体过滤与
  katex/shiki/markdown vendor 分块。排除 DSH 的独立服务拒绝、boot manifest、
  preview 页面与产品隔离插件。

## 协议接入

应用直连 `apps/server`：通过 `POST /auth/ws-ticket` 获取一次性 Chord ticket，
打开 `/chord?ticket=…`，列出会话，以 `clientType: "web"` 与服务端配置的模型
建立 attachment，并消费已提交/实时会话消息。Web 会话的模型和工具在服务端执行；
浏览器不接收 model/env 执行命令。

## 打包

`npm run build -w @cloud-pi/client-web` 生成 `dist/`；`apps/server` 在 `/ui/`
提供它，Electron 通过 `cloud-pi://app/` 提供它。
