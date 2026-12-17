# 协议说明

`@cloud-pi/protocol` 定义了基于 Chord（`/chord`）传输的带版本号（`PROTOCOL_VERSION = 1`）、对等式 `command` / `reply` 协议契约。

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
- `role`: 可选 `"writer"` | `"reader"`（当前服务端强制单一独占写者）
- `commands`: `{ accepts, emits }` 双向指令能力声明
- `tools`: 声明的本地工具列表（`web` 为空）
- `models` / `activeModel`: 客户端本地模型清单（`web` 不上报）

## 核心指令一览

| 指令 | 方向 | 流式 | 用途 |
| --- | --- | --- | --- |
| `hello` | 客户端 → 服务端 | 否 | 鉴权、能力协商、新建或附加会话 |
| `conversation.submit` | 客户端 → 服务端 | 否 | 提交用户输入或斜杠控制命令 |
| `conversation.abort` | 客户端 → 服务端 | 否 | 中止当前生成与工具执行 |
| `conversation.history` | 客户端 → 服务端 | 否 | 分页拉取历史转录记录 |
| `conversation.listSessions` | 客户端 → 服务端 | 否 | 按 `clientId` / `clientIds` / `userId` 过滤会话列表 |
| `conversation.newSession` | 客户端 → 服务端 | 否 | 在服务端开启新会话 |
| `conversation.resumeSession` | 客户端 → 服务端 | 否 | 将连接租约切换到已有会话 |
| `conversation.selectModel` | 客户端 → 服务端 | 否 | 切换当前会话模型 |
| `model.invoke` | 服务端 → 客户端 | 是 | 反向 RPC，驱动客户端本地模型流式推理 |
| `env.invoke` | 服务端 → 客户端 | 是 | 反向 RPC，在客户端本地执行文件与命令操作 |

## 远端执行环境方法（`env.invoke`）

`EnvMethodSchema` 允许服务端反向调用：`absolutePath`、`joinPath`、`readTextFile`、`openTextLineReader`、`readTextLines`、`readBinaryFile`、`openBinaryReader`、`writeFile`、`appendFile`、`truncateFile`、`flushFile`、`flushDir`、`renameFile`、`fileInfo`、`listDir`、`listFiles`、`openDirReader`、`canonicalPath`、`exists`、`createDir`、`remove`、`createTempDir`、`createTempFile`、`cleanup`、`exec`，以及流式句柄方法（`reader.*`、`lineReader.*`、`dirReader.*`）。

## 浏览器认证（`POST /auth/ws-ticket`）

由于浏览器原生 `WebSocket` 构造器无法附加自定义 `Authorization` 请求头，`client-web` 会先携带 Bearer token 向 `/auth/ws-ticket` 换取一次性短期 ticket（配置 `--cors-origin` 后支持跨域），再连接 `/chord?ticket=<one-time-token>`。
