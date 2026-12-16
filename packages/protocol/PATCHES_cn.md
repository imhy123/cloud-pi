# 实现说明

本包包含基于已发布 Chord 1.10.0 的 cloud-pi 原创协议定义与合约，没有上游 vendored 基线。`SOURCES.json` 记录了全部原创文件。

- 全部协议报文统一收敛为对等式的两类（`kind: "command"` 与 `kind: "reply"`），均携带 `version: PROTOCOL_VERSION`、`command`、`requestId`、可选发起方 `sender`（`"client" | "server"`）、回复可选流式字段（`seq`、`final`）以及隔离业务字段的 `payload`。
- `COMMAND_CATALOG` 作为单一事实来源声明每条指令的合法发起方与流式标志；双方在 `hello` 握手时对称上报 `commands: { accepts, emits }` 指令能力列表。
- `ModelInfoSchema` 与 `@cloud-pi/models` 的 `ModelSummary` 对齐，同时保持 `@cloud-pi/protocol` 零工作区运行时依赖、浏览器安全且不携带任何凭证。
- `ConversationMessageSchema` 与 `ContentBlockSchema` 替代了原有的不透明 `Json` 视图：服务端统一将 `pi-durable` 内部记录投影为强类型内容块，各形态客户端（`tui`、`electron`、`web`、`headless`）按自身 `DisplayCapabilities` 渲染。
