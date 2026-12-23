# 架构设计

`cloud-pi` 将云端持久化 Agent 编排与本地轻客户端执行/展示清晰拆分开。

## 权限与职责划分

| 关注点 | 服务端（`@cloud-pi/server`） | 原生客户端（`client-tui`、`client-electron`） | 浏览器端（`client-web`） |
| --- | --- | --- | --- |
| Agent 循环与调度 | `pi-durable` Harness 与 SQLite | 无 | 无 |
| 模型凭据与 HTTP 调用 | `<agentDir>/models.yml`（供 `web` 使用） | `~/.cloud-pi/client/models.yml`（通过 `model.invoke`） | 复用服务端模型 |
| 工具包装与持久化 | CodingTools（`read`、`write`、`edit`、`bash`） | 通过 `/env`（`env.tunnel`）运行本地 `@earendil-works/pi-env` 守护进程 | 在 `server:local`（`NodeExecutionEnv`）执行 |
| 传输层 | HTTP + `/chord` + `/env` WebSocket | 出站 WS + Bearer 鉴权 | Ticket 换票（`/auth/ws-ticket`）+ WS |

由于 Harness 驻留在服务端，客户端断线或在 TUI 与 Electron 之间切换都不会中断持久化会话状态。

## 双层客户端身份

- **`clientId`（`common.clientId`）**：保存在 `~/.cloud-pi/client/client.yml`（浏览器存在 `localStorage`）中的持久化 UUID。原生客户端在 `.client.yml.lock` 跨进程锁下安全共享该标识，因此 TUI 与 Electron 可共享并接续同一批会话。
- **`instanceId`（`${clientId}.${clientType}.${pid}`）**：每次 `hello` 握手上报的进程级运行时标识，用于准确区分并发连接。
- **网络对端信息**：WebSocket 对端的 `remoteAddress:remotePort` 仅附加到 Chord connection principal 用于排错与审计日志，绝不作为持久归属键。

## 会话隔离与并发控制

服务端的 `AttachmentManager` 基于按会话划分的 `ConversationSlot`、与 Roam 对齐的 `SessionDoc`（`workspaceId`、`location`、`capabilities`）以及写入 SQLite 的 `ConversationBindingDoc` 管理多端并发：

- 多个客户端可以并发连接同一或不同会话（默认 `multi-writer`，并支持 `role: "reader"` 只读观察者与 `whenBusy`：`steer` / `followUp` / `reject`）。
- 客户端上报的模型注册在隔离的虚拟 provider（`cloud-pi-client:conv:<id>`）下，不会对其他连接可见。
- `envFor(conversationId, cwd)` 经由 `EndpointRegistry` 将工具调用路由至绑定的 `/env` `@earendil-works/pi-env` 隧道（纯服务端运行使用 `server:local` `NodeExecutionEnv`）。
- 纯服务端运行中，`reader` 或 UI 客户端断连不会中止 Harness；承载当前会话模型或 `pi-env` 工作区的客户端断连会使在途客户端工作失败，不会静默回退到 `server:local`。

## 演进路线：用户鉴权、ACL 与分布式控制面

`ConversationBindingDoc` 已预留 `ownerUserId` 与 `acl`（`writers`、`readers`）字段，`listSessions` 也已支持 `clientIds` / `userId` 过滤。后续会在 `clientId` 之上叠加用户认证与集中式控制面 / 目录数据库，将同一用户关联到分布在多台机器上的 `cloud-pi` Server/SQLite 节点。
