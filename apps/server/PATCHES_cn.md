# 实现说明

本应用为 cloud-pi 原创代码，通过 npm 使用 Chord、pi-ai、pi-durable 1.10.0，
没有 vendor p2 或 opencode。上游 CodingTools、NodeExecutionEnv 通过 npm 依赖复用。

- `chord/service.ts`：每条 WebSocket 有独立 principal 和附件所有权；关闭只释放自身租约。
  Chord 1.10 的远程契约各自只有一组方法，路由和附件授权继续使用已验证连接的 principal。
- `runtime/attachment.ts`、`runtime/manager.ts`：有界操作、显式取消、有序模型事件、
  历史分页及持久客户端绑定。
- `main.ts`、`runtime/attachment.ts`：诊断日志写入 `<agentDir>/logs`；设置
  `CLOUD_PI_LOG_LLM=1` 后，以 JSONL 记录每次完整模型请求与最终响应，包括压缩调用。
- `runtime/remote-env.ts`：TUI/headless 附件的文件/进程远程方法传递取消信号。
- `runtime/manager.ts`、`runtime/attachment.ts`：Web/Electron 附件使用服务端
  `models.yml` provider 与服务端本地 `NodeExecutionEnv`；TUI/headless 附件仍在
  客户端执行模型/工具。
- `http-server.ts`：在 `/ui/` 提供 `@cloud-pi/client-web`（含 SPA 回退），并为
  浏览器 WebSocket 升级签发一次性 `/auth/ws-ticket`。
- `agent/client-provider.ts`：基于客户端的稳定模型身份，不依赖临时 attachment ID；
  安装客户端 provider 后才开始 Harness 调度。
- `models/service.ts`、`models/providers.ts`：通过 `@cloud-pi/models` 与 `@cloud-pi/catalog`
  加载服务端独占的 `<agentDir>/models.yml` 与 `<agentDir>/models.db`，在请求时惰性解析凭证并注册到
  `MutableModels`，同时向 `/health` 提供脱敏摘要，不与 `cloud-pi-client` 冲突。
- `instance.ts`：独立进程锁与原子发布实例元数据；本地鉴权控制与运行时 bearer 分离。
- `test/models-service.test.ts`、`test/runtime-regressions.test.ts`、`test/e2e.test.ts`：
  服务端模型加载/惰性鉴权/隔离、shell 取消、连接所有权与断开、流序号校验、历史分页，
  以及未完成生成的真实跨进程硬崩溃恢复。
