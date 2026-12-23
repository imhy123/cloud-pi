# @cloud-pi/protocol

cloud-pi 客户端（`tui`、`electron`、`web`、`headless`）与持久化服务端共享的带版本号、对等式 `command` / `reply` 协议与 Chord RPC 合约。包版本 `0.0.1`，`PROTOCOL_VERSION = 1`，Chord `1.11.0`。

## 模块结构

- **协议信封**（`src/protocol.ts`）：`PROTOCOL_VERSION`、`PeerRole`（`client | server`）、`MessageKind`（`command | reply`）、`CommandEnvelope`、`ReplyEnvelope` 与受限基础类型。
- **统一指令与回复**（`src/commands.ts`）：
  - `COMMAND_CATALOG`：静态指令注册表，集中声明每条指令的合法发起方与流式语义（`hello`、`model.invoke`、`env.tunnel`、`tool.invoke`、`task.cancel`、`settings.update`、`conversation.submit`、`conversation.abort`、`conversation.next`、`conversation.history`、`conversation.listSessions`、`conversation.newSession`、`conversation.resumeSession`、`conversation.setModel`）。
  - `PeerCommandCapabilitiesSchema`（`{ accepts, emits }`）、`DEFAULT_SERVER_COMMANDS` 与 `DEFAULT_CLIENT_COMMANDS`，握手时双方对称声明各自可接收与可发出的指令列表。
  - 报文严格收敛为两类：`CommandMessageSchema`（`kind: "command"`）与 `ReplyMessageSchema`（`kind: "reply"`，通过 `seq` 与 `final` 支持流式回复）。
- **模型描述**（`src/models.ts`）：与 `@cloud-pi/models` 的 `ModelSummary` 对齐的脱敏 `ModelInfoSchema`，以及结构化错误分类 `ModelErrorMetaSchema`。
- **客户端能力**（`src/capabilities.ts`）：`ClientTypeSchema`、`DisplayCapabilitiesSchema`、`CLIENT_CAPABILITY_PRESETS`、`resolveDisplayCapabilities` 与 `ClientToolDescriptorSchema`。
- **强类型对话内容**（`src/content.ts`）：`ContentBlockSchema`（`text`、`markdown`、`thinking`、`tool_call`、`tool_result`、`image`、`status`）与 `ConversationMessageSchema`。
- **Roam 对齐的会话领域模型**（`src/session.ts`）：`WorkspaceId`、`ROOT_WORKSPACE_ID`、`SERVER_LOCAL_MACHINE_ID`、`SessionLocationSchema`、`ResourceRoleSchema`、`SessionCapabilitiesSchema` 与 `WhenBusySchema`（`steer` / `followUp` / `reject`）。
- **状态栏快照与合并**（`src/status.ts`、`src/utils/status-utils.ts`）：服务端与本地状态 schema 及合并辅助函数。
- **Chord 合约**（`src/contracts/`）：`Runtime`（`attach`、`next`、`push`、`detach`）与 `Conversation`（`history`、`submit`、`setModel`、`abort`、`next`）。

浏览器安全：不含文件系统、凭证、TUI、模型解析或启动副作用。

```ts
import {
	CHORD_PATH,
	CLIENT_CAPABILITY_PRESETS,
	COMMAND_CATALOG,
	Conversation,
	DEFAULT_CLIENT_COMMANDS,
	DEFAULT_SERVER_COMMANDS,
	ENV_PATH,
	PROTOCOL_VERSION,
	Runtime,
} from "@cloud-pi/protocol";
```

服务端在 `/chord`（`CHORD_PATH`）上提供上述合约，在 `/env`（`ENV_PATH`）上提供经过鉴权的二进制 `@earendil-works/pi-env` 数据流；客户端在 WebSocket 握手请求头中携带共享开发令牌（`CLOUD_PI_SERVER_TOKEN`）。协议不传输任何模型厂商凭证。

构建：`npm run build -w @cloud-pi/protocol`。
测试：`npm run test -w @cloud-pi/protocol`。
分发：`npm run test:dist -w @cloud-pi/protocol`。
