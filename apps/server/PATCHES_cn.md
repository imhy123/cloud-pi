# 实现说明

本应用为 cloud-pi 原创代码，通过 npm 使用 Chord、pi-ai、pi-durable 1.11.0，
没有 vendor p2 或 opencode。上游 CodingTools、NodeExecutionEnv 通过 npm 依赖复用。

- `chord/service.ts`：每条 WebSocket 有独立 principal 和附件所有权；关闭只释放自身租约。
  Chord 1.11 的远程契约各自只有一组方法，路由和附件授权继续使用已验证连接的 principal。
- `runtime/binding-doc.ts`、`runtime/attachment.ts`、`runtime/manager.ts`：有界操作、
  显式取消、有序模型事件、历史分页、SQLite `SessionDoc`（`workspaceId`、`location`、
  `capabilities`）与 `ConversationBindingDoc` 持久化、`multi-writer` 并发与
  `role: "reader"` 只读观察者、`whenBusy`（`steer` / `followUp` / `reject`），以及
  UI 断连解耦（纯服务端运行不受影响；客户端托管运行失败在途客户端工作且不回退至
  `server:local`）。
- `main.ts`、`runtime/attachment.ts`：诊断日志写入 `<agentDir>/logs`；设置
  `CLOUD_PI_LOG_LLM=1` 后，以 JSONL 记录每次完整模型请求与最终响应，包括压缩调用。
- `runtime/pi-env-bridge.ts`、`runtime/endpoint-registry.ts`、`http-server.ts`：
  通过经过鉴权的 `/env` 二进制 WebSocket 隧道接入 `@earendil-works/pi-env` 的
  `Connection` 与 `RemoteExecutionEnv`，替代原手写 `env.invoke` 远程方法。
- `runtime/manager.ts`、`runtime/attachment.ts`：浏览器（`web`）附件使用服务端
  `models.yml` provider 与服务端本地 `NodeExecutionEnv`；TUI、headless 与
  Electron 附件运行本地模型（`model.invoke`）并通过 `/env` 接入本地
  `@earendil-works/pi-env` 守护进程。
- `http-server.ts`：在 `/ui/` 提供 `@cloud-pi/client-web`（含 SPA 回退），并为
  浏览器 WebSocket 升级签发一次性 `/auth/ws-ticket`。
- `agent/client-provider.ts`：基于客户端的稳定模型身份，不依赖临时 attachment ID；
  安装客户端 provider 后才开始 Harness 调度。
- `models/service.ts`、`models/providers.ts`：通过 `@cloud-pi/models` 与 `@cloud-pi/catalog`
  加载服务端独占的 `<agentDir>/models.yml` 与 `<agentDir>/models.db`，在请求时惰性解析凭证并注册到
  `MutableModels`，同时向 `/health` 提供脱敏摘要，不与 `cloud-pi-client` 冲突。
- `instance.ts`：独立进程锁与原子发布实例元数据；本地鉴权控制与运行时 bearer 分离。
- `test/models-service.test.ts`、`test/roam-model.test.ts`、`test/attachment.test.ts`、
  `test/runtime-regressions.test.ts` 与 `test/e2e.test.ts`：服务端模型加载/惰性鉴权/隔离、
  Roam 对齐的 `SessionDoc`/多写者/只读观察者/断连语义、`/env` `pi-env` 隧道路由、
  shell 取消、连接所有权与断开、流序号校验、历史分页，以及未完成生成的真实跨进程硬崩溃恢复。

## 会话模型选择

仅写入者可以初始化会话。拥有配置权限的写入者可以通过 `conversation.setModel` 切换空闲会话的模型。服务端在同一事务中更新会话模型和 Harness 配置，刷新模型租约并保留原工作区。
