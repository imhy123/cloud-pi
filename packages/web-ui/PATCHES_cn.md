# 移植说明

基线：DeepSeek Harness `dsh-v0.2.3-alpha.4`，
commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`。

## 保留内容

- `src/store/`：保留 snapshot/selector 契约；引擎以无依赖可观察 store 替换
  zustand/immer，每次更新克隆普通状态草稿并保留持久化语义。
- `src/primitives/`：DSH React 基础组件（控件、图标、Markdown、设置表单、
  code/terminal/read/diff/search 块、浮层、JSON 查看器），重写导入并添加
  来源头；DSH 品牌图形已移除。
- `src/theme/styles/`：`--dsw-*` 设计令牌与样式表原样保留，包括 Montserrat
  WOFF2 及其 OFL 声明。
- `src/adapter/`：新增 cloud-pi 协议层：浏览器 Chord 传输与
  `/auth/ws-ticket`、可观察会话 store、聊天投影、品牌/主题/i18n 上下文，
  以及连接配置持久化。
- `src/components/`：适配后的应用壳、侧栏、会话、输入框、工具卡片、连接页、
  设置和品牌字标。它们以 props 与 React context 替代 DSH Cordis slots/services。

## 有意差异

- 不再引用 `@deepseek-ai/*` 或 Cordis。基础组件内部的 barrel 自引用改为
  `@cloud-pi/web-ui/primitives`。
- 不移植 `BrandWordmark` 和 DSH fish logo。`CloudPiWordmark` 保持
  `cloud-pi` 为主品牌，并可选渲染合作方徽标。
- 剪贴板与浏览器定时器使用 DOM `number` 类型。
- DSH 基于 slot 的 `AppFrame`/`SidebarRoot` 几何与 store 引擎由更小的 React
  组合替代；浏览器安全的列宽计算保留在 `src/components/columns.ts`。
- 与 DSH 服务图高度耦合的 `ui-chat`、`ui-conversation`、`ui-tool`、
  `ui-input-trigger`、`ui-commands`、`ui-model-selection`、`ui-settings*`
  不作为 service 移植；其用户界面以 cloud-pi 原生组件实现于保留的基础组件之上。
- DSH 账号、品牌、遥测、反馈、插件市场、Cordis 内部、原生 addon、右侧工作台、
  approval 与 user-question 包均排除。

## 验证

`npm run typecheck -w @cloud-pi/web-ui`、`npm run test -w @cloud-pi/web-ui`
以及 `@cloud-pi/client-web` 的 Vite 构建覆盖保留 UI 与适配层。

## 会话模型选择

浏览器通过 `conversation.setModel` 切换已连接会话的模型，确认成功后更新选择。
