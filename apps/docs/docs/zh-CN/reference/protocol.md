# 协议说明

`@cloud-pi/protocol` 定义了基于 Chord（`/chord`，`CHORD_PATH`）传输的带版本号（`PROTOCOL_VERSION = 1`）、对等式 `command` / `reply` 协议契约，以及用于二进制 `@earendil-works/pi-env` 工作区隧道的 `/env`（`ENV_PATH`）端点。

## 报文封装

所有消息均为 `command` 或 `reply`，统一包含以下字段：

- `version`: `1`
- `kind`: `"command"` | `"reply"`
- `command`: 来自 `COMMAND_CATALOG` 的指令名
- `requestId`: 请求关联标识
- `sender`: 可选的 `"client"` | `"server"`
- `payload`: 隔离的业务载荷
- `seq` / `final`（reply 专用）：流式序号与结束标记

## `hello` 握手与能力协商

连接建立时，客户端发送 `hello` 携带：

- `clientId`（持久化 owner 身份）与 `instanceId`（`${clientId}.${clientType}.${pid}`）
- `clientType`: `"tui"` | `"electron"` | `"web"` | `"headless"`
- `role`: 可选 `"writer"` | `"reader"`（默认 `multi-writer`；`reader` 作为只读观察者接入）
- `commands`: `{ accepts, emits }` 双向指令能力声明
- `tools`: 声明的本地工具列表（`web` 为空）
- `models` / `activeModel`: 客户端本地模型清单（`web` 不上报）

## 核心指令一览

| 指令 | 方向 | 流式 | 用途 |
| --- | --- | --- | --- |
| `hello` | 客户端 → 服务端 | 否 | 鉴权、能力协商、新建或附加会话 |
| `conversation.submit` | 客户端 → 服务端 | 否 | 提交用户输入或斜杠控制命令（支持可选 `whenBusy`: `"steer"` \| `"followUp"` \| `"reject"`） |
| `conversation.abort` | 客户端 → 服务端 | 否 | 中止当前生成与工具执行 |
| `conversation.history` | 客户端 → 服务端 | 否 | 分页拉取历史转录记录 |
| `conversation.listSessions` | 客户端 → 服务端 | 否 | 按 `clientId` / `clientIds` / `userId` 过滤会话列表 |
| `conversation.newSession` | 客户端 → 服务端 | 否 | 在服务端开启新会话 |
| `conversation.resumeSession` | 客户端 → 服务端 | 否 | 接入或切换至已有会话 |
| `conversation.setModel` | 客户端 → 服务端 | 否 | 拥有 configure 权限的写入者可切换空闲会话的模型 |
| `model.invoke` | 服务端 → 客户端 | 是 | 反向 RPC，驱动客户端本地模型流式推理 |
| `env.tunnel` | 客户端 ↔ 服务端 | 是 | 协商经过鉴权的二进制 `/env` `@earendil-works/pi-env` 隧道能力 |

## 远端执行环境（`/env` `pi-env` 隧道）

原生客户端（`tui`、`headless`、`electron`）启动本地 `@earendil-works/pi-env` 守护进程（`localDaemon()`），通过 `bridgePiEnvSocket` 将其二进制帧协议桥接到鉴权的 `/env`（`ENV_PATH`）WebSocket。服务端将该流封装为 `RemoteExecutionEnv`，经由 `EndpointRegistry` 路由工具调用（原生支持 `listFiles`），工作区始终留在客户端本地。此机制替代了原有的 `env.invoke` 反向 RPC 与 `EnvMethodSchema`。

## 浏览器认证（`POST /auth/ws-ticket`）

由于浏览器原生 `WebSocket` 构造器无法附加自定义 `Authorization` 请求头，`client-web` 会先携带 Bearer token 向 `/auth/ws-ticket` 换取一次性短期 ticket（配置 `--cors-origin` 后支持跨域），再连接 `/chord?ticket=<one-time-token>`。
