# cloud-pi

一个团队与多设备共用的编码 agent：pi 的内核运行在云端，本地只跑瘦客户端，会话可以随时在笔记本和云端之间移交。

**状态：早期实现。** 下文设计章节仍是长期目标。durable 往返与 React Web/Electron
客户端已实现：服务端持有 pi-durable Harness、SQLite 记录、调度、工具包装以及服务端
`models.yml`；TUI、headless 与 Electron 客户端则持有模型请求与本地工作区。浏览器
（`web`）会话在服务端执行已配置模型和工具。Chord（`/chord`）承载认证后的执行与会话
契约，`/env` 承载原生客户端的二进制 `@earendil-works/pi-env` 工作区隧道。

## 运行第一个 durable 往返

权限按进程划分：

- **客户端**：`~/.cloud-pi/client/models.yml`、provider 凭据与 headers、provider HTTP
  流量、启动工作目录、文件系统与子进程。它运行 pi-ai provider 和本地
  `@earendil-works/pi-env` 守护进程，并通过经过鉴权的 `/env` 二进制 WebSocket 隧道
  桥接至服务端；不运行 agent 循环或第二个 Harness。
- **服务端**：pi-durable Harness、SQLite 数据库、输入接纳、记录、生成/工具任务调度、
  CodingTools 包装以及服务端 `models.yml`。浏览器（`web`）附件选择服务端配置模型，
  并在服务端本地 `NodeExecutionEnv` 中执行工具；TUI、headless 与 Electron 附件仍在
  客户端执行模型请求与工作区操作。

```sh
export CLOUD_PI_SERVER_TOKEN='choose-a-development-token'
npm run build
npm run server -- --agent-dir /tmp/cloud-pi-agent --listen 127.0.0.1 --port 10240
# 另一个终端，使用同一 token
npm run client -- --host ws://127.0.0.1:10240
# 或服务端开启 --serve-web 后打开内置 Web 客户端
open http://127.0.0.1:10240/ui/
# 或启动连接该服务端的 Electron 客户端
npm run client:electron
```

`npm run build` 也会构建 `@cloud-pi/client-web` 与 `@cloud-pi/client-electron`。
代码格式化采用 Biome（2 空格缩进、120 列宽），通过 `npm run format` 与 `npm run format:check` 执行，并自动读取各包的 `SOURCES.json` 跳过上游 `verbatim` 文件（`npm run test:format` 验证排除规则）。
服务端内置 `/ui/` 静态 Web 托管通过 `--serve-web`（或 `CLOUD_PI_SERVE_WEB=1`）按需开启；
独立静态部署的 `client-web` SPA 可通过 `--cors-origin` / `CLOUD_PI_CORS_ORIGINS` 配置跨域接入，
并支持通过 URL 参数（如 `#server=https://host:10240&token=...`）跳过首次配置页直连。
浏览器（`web`）会话使用服务端 `<agentDir>/models.yml` 与服务端本地工具执行；
TUI、headless 与 Electron 客户端共享 `~/.cloud-pi/client`（含 `models.yml`、`client.yml` 及可选按类型覆盖的 `client.<type>.yml`），在本地执行模型与工具。

Chord RPC 端点为 `/chord`，原生客户端另行建立经过鉴权的 `/env` 二进制 WebSocket
隧道以承载 `@earendil-works/pi-env`。token 通过 WebSocket 握手 `Authorization` 头发送，
与本地实例停止 token 分离。原生客户端将持久化的 `common.clientId` UUID 保存在
`~/.cloud-pi/client/client.yml`（TUI 与 Electron 在跨进程配置锁下安全共享），并在
`hello` 握手中携带每进程运行时标识 `instanceId`（`${clientId}.${clientType}.${pid}`）。
服务端在 SQLite 中使用与 Roam 对齐的 `SessionDoc`（`workspaceId`、`location`、
`capabilities`）与 `ConversationBindingDoc` 维护会话并发状态，默认支持
`multi-writer` 多写者并发、`role: "reader"` 只读观察者与 `whenBusy`（`steer` /
`followUp` / `reject`）。

### 身份、ACL 与分布式多节点演进架构（路线图）

- **当前阶段**：会话元数据（`SessionDoc`：`workspaceId`、`location`、`capabilities`）与归属租约（`ConversationBindingDoc`：含 `ownerClientId` 以及预留的 `ownerUserId`、`acl` 字段）持久化在服务端 `pi-durable` SQLite 中；`instanceId` 与 WebSocket 对端 `remoteAddress:remotePort` 仅用于运行时连接区分、路由、排错与日志审计，不作为持久归属键。单节点内的 `multi-writer` 并发与 `role: "reader"` 只读观察者已实现。
- **目标鉴权 / 控制面**：后续引入用户认证与 ACL 后，将由上层集中式控制面 / 目录数据库把同一认证用户（及过渡期多个历史 `clientId`）关联到分布在不同机器上的多个 `cloud-pi` Server/SQLite 节点，实现跨设备/跨节点会话发现与多端协同。

模型选择是 `@cloud-pi/models` 组合顺序中第一个**已配置** provider 的第一个 chat 行
（不保证是 YAML 第一行）。image/embedding/tiny 等非 chat 行会跳过。启动只加载离线
目录，不执行发现。三行内置配置即可工作：

```yaml
# ~/.cloud-pi/client/models.yml
providers:
  opencode-go:
    apiKey: OPENCODE_GO_API_KEY
```

自定义 OpenAI 兼容端点沿用同一 omp 结构：

```yaml
providers:
  fixture:
    baseUrl: http://127.0.0.1:11434/v1
    api: openai-completions
    apiKey: LOCAL_KEY
    models:
      - id: local-model
        name: Local Model
        api: openai-completions
        contextWindow: 32768
        maxTokens: 8192
```

本里程碑支持的执行 API：OpenAI Chat Completions、OpenAI Responses、Anthropic
Messages、Google Generative AI、Google Vertex 及已安装 pi-ai 适配器支持的 Azure
OpenAI Responses。其他 catalog API 或无法翻译必要 compat 的模型会以本地化错误明确
拒绝，不提供通用 OpenAI 回退。`auth: oauth` 与 `transport: pi-native` 仍是元数据：
OAuth 登录、通过 omp 网关执行请求以及完整 provider 对等性尚未实现。

工作区是客户端启动目录。工具副作用、spill 文件与子进程都留在那里。`read`、`write`、
`edit`、`bash` 是原版 pi-durable CodingTools：原生客户端经由 `/env` 上的
`@earendil-works/pi-env` 执行（原生支持 `listFiles`），`server:local`（`web`）经由
`NodeExecutionEnv` 执行。

离线与失败行为：缺失/非法 models.yml 时 TUI、设置、本地命令与草稿仍可用，但远程提示
以本地化说明禁用。缺 token/服务端/模型同样不会阻塞启动。`/clear` 只清本地显示；
`/abort` 取消 durable 运行、provider HTTP 请求与客户端 shell；Ctrl+C 仍退出并清理
客户端操作。纯服务端运行中，`reader` 或 UI 客户端断连不会中止 Harness；承载当前会话
模型或 `pi-env` 工作区的客户端断连后，在途客户端工作会失败且不会静默回退到
`server:local`。同一身份重连会推进 epoch 并对账已提交记录。

限制：分布式副作用不是 exactly-once。pi-durable 在执行前记录工具意图，但无法原子
提交外部写入或 shell 命令。客户端在副作用中途消失会得到 interrupted/unknown 结果，
不安全操作不会自动重放。服务端重启保留 durable 数据库与 SQLite 会话绑定，但不会在不同客户端
上恢复中断的 provider 流或 shell 命令。完整用户账号/ACL 控制面、模型 failover、
`/models`、客户端/服务端模型策略与来源同步仍属未来工作。

Chord 插件、pi-durable 扩展与 p2 应用兼容是不同层次：Chord 提供 link、contract 与
facet；pi-durable 提供 durable Harness 与 CodingTools 等扩展；`@p2/app/v1/*` 未实现。


连接所有权与隔离：多个客户端可以并发连接至同一会话或不同会话（默认 `multi-writer`，
或只读 `role: "reader"` 观察者）。`EndpointRegistry` 将每个会话的执行环境路由到其绑定的
`/env` `@earendil-works/pi-env` 隧道（纯服务端运行路由至 `server:local`）。客户端上报的
本地模型按会话注册在独立虚拟 provider（`cloud-pi-client:conv:<id>`）下，对其余附件完全
不可见，并在断连时立即移除。崩溃恢复时的模型身份基于持久化 `clientId` 与会话 ID，而不
是 attachment epoch；只有安装该客户端的 provider 后才恢复 Harness。生成任务恢复时可能
重新发起 HTTP 请求；有副作用的 shell/文件操作继续遵守 pi-durable 的非安全重放策略。

流式进度按顺序确认，事件/批次和队列均有字节上限；序号缺口使操作明确失败。
TUI 从已提交的 `pi.live` 文档展示进度，通过历史分页加载旧记录并保留在本地。
若提交确认丢失，请重试同一条消息：客户端在重连后保留 requestId，不会静默接纳第二次输入。

`auth: none` 和 `authHeader: false` 禁止生成鉴权头，但保留显式配置的 headers。
`whenThinking`、`extraBody`、effort 映射/路由和 budget 覆盖按请求转换；已安装 transport
不支持的显式 compat 字段会明确报错，不会静默丢弃。首次并发启动只发布一个完整客户端身份。


---

## 1. 这是什么

cloud-pi 是 [pi](https://github.com/earendil-works/pi) 的一种发行形态：agent 内核跑在你控制的服务器上，客户端在本地连接它。功能上同时从 pi 和 [oh-my-pi](https://github.com/can1357/oh-my-pi)（一个基于 Bun 的 fork，TUI 更重、agent 功能更多）取材，但主体是 pi。

三个定义性特征：

1. **一套环境，团队共用 / 一人跨设备。** 依赖、凭据、skills、MCP server、仓库 checkout 都在服务端，本地无需逐台配置。
2. **会话可移动。** 在笔记本上 `cloud-pi up` 开始工作，随时把会话移交给云端，合上盖子它继续跑。移交即终结本地能力：此后工具只在服务端执行。
3. **可复现的部署单元 = harness。** 服务端镜像和每个客户端二进制都由同一套声明式包集合构建。第三方用一个签名产物就能分发 skills、MCP server、二进制、配置。
4. **知识集中沉淀在 harness 之外。** harness 保持不可变；一个独立的记忆服务承载团队所学，每个会话（包括面向业务的实例）挂载它被允许看到的层。

### 非目标

- 不做新的 agent 循环、模型层、会话格式。这些 pi 已有。
- 不做终端共享服务。客户端不渲染远程 PTY（见 §4）。
- 不做多租户 PaaS。部署模型是一个团队或一个人跑一台服务器。

---

## 2. 架构

```
                      ┌──────────────────────────────────────────────┐
                      │  云端主机                                     │
                      │                                              │
                      │  ┌────────────┐   stdio JSONL  ┌─────────┐ │
   WebSocket (WSS) ───┼──┤ 网关       ├───┬────────────┤ pi --mode │ │
                      │  │ (成帧/鉴权 │   ├────────────┤ rpc       │ │
                      │  │ /多播/心跳)│   ├────────────┤ (会话)     │ │
                      │  └────────────┘   └────────────┴────┬────┘ │
                      │        │  overlay fs │ rclone/FUSE │ inject │
                      │   harness 镜像    工作区树        registry  │
                      └────────────────────────────────┬─────────┘
                                                       │ 挂载（按 profile）
                                                       ▼
                     ┌─────────────────────────────────────────────┐
                     │  记忆服务（外接，可变）                        │
                     │  raw 层 → 注入层（晋升）                      │
                     └─────────────────────────────────────────────┘

  客户端：pi-tui 终端客户端 · React Web 客户端 · Electron 壳（安全 preload + 服务端工具执行）
```

自下而上的分层：

| 层 | 内容 | 来源 |
|---|---|---|
| Agent 内核 | 模型路由、工具、会话、压缩、扩展 | pi（不改，`--mode rpc`） |
| 传输 | pi RPC JSONL over WebSocket + 控制信封 | 新建（很薄） |
| 会话视图模型 | 事件 → UI 状态（消息、流式、工具状态、用量、上下文） | 新建，各客户端共用 |
| 客户端 | 终端 UI、Web UI、桌面壳 | pi-tui（终端）+ 新建（Web） |
| Harness | 包格式、构建服务、镜像与二进制装配 | 新建 |
| 记忆 | 团队知识库：摘要、教训、runbook | 新建；外接服务，先用最简存储 |

---

## 3. 术语

- **harness** — 一个部署单元：服务端镜像（云）或客户端二进制（本地）+ 装进去的包集合。同一份 harness 定义，不同 target。
- **harness package（`.hpkg`）** — 类 deb 产物：元数据、载荷（skills/prompts/扩展/MCP/二进制/配置）、按 target 与 arch 的安装规则。
- **会话（session）** — 一段 pi 对话，由其 JSONL 会话文件标识。UI 模式是**进程**的属性而不是会话的属性；任何客户端都能 resume 同一会话。
- **placement** — 一次工具调用在哪里执行：`local` 或 `remote`。
- **handover（移交）** — 会话的 placement 授权权在客户端与云端之间转移。
- **记忆服务（memory service）** — 外接、可变的团队知识存储（摘要、教训、runbook）。会话启动时挂载；永不进入 harness 镜像。
- **visibility（可见性）** — 记忆层的访问级别（`team` / `org` / `external`），挂载时选择。同一镜像，不同挂载 profile。

---

## 4. 传输与协议

### 4.1 保留 pi 的 RPC 协议作为线格式

`pi --mode rpc` 通过 stdin/stdout 讲 JSONL：命令、响应、会话事件，外加一个扩展 UI 的请求/响应子协议。它是**语义化**的（消息、工具调用、状态增量），不是 ANSI。cloud-pi 保留这个接口。

网关为每个会话 spawn 一个 pi 进程，把 JSONL 行以 WebSocket **二进制帧**转发（不要用文本帧，base64 白付 33%），并在两个方向上尊重背压。

在网关侧新增、而不是塞进 pi 的东西：

| 关注点 | 做法 |
|---|---|
| 鉴权 | 连接时 token 或 mTLS，身份绑定到会话 |
| 多路复用 | 初期一个连接 ↔ 一个会话；信封里留 `session` 字段以便扩展 |
| 重连同步 | `get_state` + 重放会话条目重建视图 |
| 存活 | WS ping/pong；断连期间服务端保持 pi 进程存活（tmux 式） |
| 客户端身份/能力 | 带版本的 hello 及确认协商（§4.5）；`cols/rows/theme/dark` 仍作为呈现参考 |

### 4.2 刻意不做 PTY 转发

PTY 管道（ttyd + xterm.js）工作量小得多，而且保真呈现所有视觉细节，但它破坏本项目两个目标：按键回显需要一个完整 RTT，且客户端 UI 不可修改。既然“终端客户端体验要和本地 pi 一致”是既定目标，客户端就必须从语义事件渲染。

### 4.3 代价：RPC 的 UI 缺口

pi 的 RPC 模式会丢弃需要真实终端的 UI 方法（`docs/rpc-extension-ui.md`）：`custom()` 返回 `undefined`；`setFooter`、`setHeader`、`setWorkingMessage/Indicator`、`setEditorComponent`、`addAutocompleteProvider`、主题切换全部 no-op。扩展仍然在服务端加载，只是画不出来。

由此产生、并被本设计接受的结果：

- 呈现归客户端：编辑器、自动补全、对话框、状态栏、spinner。
- 内置 footer 的数据客户端可以从事件流自己算（`message_update.usage`、`message_end`）。扩展若要向客户端传达意图，只能走那条唯一还活着的通道：`setStatus(key, text)` 与 `setWidget(key, string[])`。
- 需要富交互 UI 的扩展必须自带客户端那一半。因此 harness 包允许携带 `client/` 载荷（见 §8）。

**这是整个项目最大的单项工程成本，也是“阶段 1 的终端客户端是一次真正的开发而非套壳”的原因。**

### 4.4 可选第三路径：SSH 零安装

PTY 透传与语义协议之间还有第三种传输：把 TUI **在服务端渲染**，通过 SSH 暴露。
`@opentui/ssh` 为每个连入的 SSH shell 建一个自己的 renderer；团队成员
`ssh team@cloud-host` 就能拿到完整界面——无需安装客户端，任意终端、任意设备。
布局在服务端完成，但按键回显仍需一个往返，所以延迟特性同 PTY 路径（§4.2）——
也和 PTY 透传一样，带不了本地工具和客户端扩展。

定位：给没有安装客户端的人与设备（以及“让我看一眼”的时刻）提供的兑底入口，
不是主路径。仅当 SSH 入口与网关走同一套鉴权时，才与 §10 的关注点兼容。

---

### 4.5 客户端身份与能力协商

以下是设计提案，尚未实现。每条连接在附着会话之前向网关发送 `hello`，声明客户端类型
（`tui`、`web`、`electron`、`im` 或其他注册类型）、应用版本、独立的协议版本、平台元数据及
呈现能力。应用版本用于诊断；兼容性由协议版本和能力确定。

平台采用结构化字段，例如 `{ "os": "linux", "arch": "x64", "distribution": "debian",
"release": "trixie" }`，展示时可派生为 `linux:x64:debian-trixie`。架构使用 `x64`、`arm64`、
`ia32` 等明确名称，避免含糊的 `x86`。浏览器和 IM 客户端可能无法得知设备系统、架构或发行版，
未知字段直接省略，不以网关宿主信息代替。已知的终端产品及版本可作诊断信息，但不能证明支持图片。

简短声明可使用预设加覆盖：

```json
{
  "type": "hello",
  "protocolVersion": 1,
  "client": { "type": "tui", "version": "0.0.1" },
  "platform": { "os": "linux", "arch": "x64", "distribution": "debian", "release": "trixie" },
  "capabilities": {
    "preset": "tui-normal@1",
    "overrides": {
      "images": { "receive": false },
      "limits": { "text": { "max": 16384, "unit": "utf8-bytes" } }
    }
  }
}
```

示例长度仅作说明。预设是不可变、带版本的协议定义，不能随服务端升级悄悄改变含义。
首批预设族建议为：

| 预设 | 目标呈现能力 |
|---|---|
| `tui-normal@1` | 丰富终端 UI、Markdown/代码块、结构化问答；图片仅在实际终端链路支持时启用 |
| `tui-simple@1` | 文本型终端、纯文本代码块及文本问答；不假设内联图片或丰富 UI |
| `im-normal@1` | adapter 提供的渠道格式、图片附件，以及渠道允许的结构化回复 |
| `im-simple@1` | 纯文本及编号/文本回复；不假设丰富格式、图片或按钮 |

统一使用 `tui-simple`，不另引入同义的 `tui-degrade`。Web 和 Electron 可以使用各自带版本的
预设或显式声明。Ghostty/Kitty 可作为 `tui-normal` 的候选，但 SSH、复用器和用户设置可能削弱
实际链路能力。预设是默认值；探测结果和渠道约束必须反映在覆盖字段中，不能仅按产品名启用功能。

展开后的能力结构应区分：

- **媒体：** 图片上传/发送与接收/显示独立声明；包括 MIME 类型及附件/内联呈现。
  能下载文件不等于能显示图片。
- **格式：** 分别声明 Markdown 子集、围栏代码块、语法高亮、链接和表格。
  IM 原生格式由 adapter 映射，不要求等同于完整 Markdown。
- **交互：** 文本回答、单选/多选、表单和审批提示；回复能否携带请求 ID 及显式取消。
  纯文本渠道可使用编号选项，但仍必须处理关联、过期和取消。
- **投递：** 流式更新、编辑已发送消息及附件。
- **限制：** 文本长度必须注明计量单位（`utf8-bytes`、`unicode-code-points` 或
  `utf16-code-units`），另声明附件字节数/数量及格式开销。限制针对每条投递消息，与传输帧
  限制不同。adapter 按实际渠道计数规则执行限制，必要时拆分文本或改为附件。

服务端展开已识别的预设，按字段合并覆盖（数组整体替换），校验限制，再与协议支持、部署策略和
adapter 约束取交集。投递会话事件前，确认协商后的协议版本及最终能力。未知预设或版本不能默认为
“normal”：应要求显式能力声明、协商已知的保守预设，或在必需功能无降级路径时拒绝握手。
未知可选字段不赋予任何能力。

能力属于连接，不属于 transcript 或会话的模型能力。同一语义事件可以在不同客户端呈现为不同
形式。能力改变需要确认更新或重连；尺寸和主题信息可独立更新。不支持的呈现要有明确回退：
代码变纯文本，图片在可用时转为可访问附件/描述，问答变为带关联关系的文本回复。无法可靠呈现的
必需审批应保持待处理或报告不支持，绝不自动批准。客户端声明只描述呈现能力，不授予本地工具
执行权或凭据使用权。

Telegram/WeChat 可以实现为服务端 adapter，但仍代表逻辑上的 `im` 客户端；渠道标识与 adapter
版本要和已知的用户应用版本分开。按会话/投递目标协商，因为渠道与聊天模式的能力可能不同。
上报的是用户侧渠道能力；adapter 宿主平台应与未知的用户设备分开。adapter 鉴权不能代替其所代表
用户及会话的授权。

### 4.6 向客户端下发 agent 设置

设计提案；配置交换与授权策略尚未实现。客户端展示的设置可能属于 agent。
完成首次经过身份认证的会话握手后，服务端应下发限定于当前用户、会话及连接的配置快照。
区分客户端自身偏好与 agent 侧设置；在客户端展示 agent 设置，不代表该值属于本地配置。

语言选择、locale 和翻译目录属于客户端设置与资源，不由 agent 下发。agent 设置描述与语言无关，
包含稳定标识、归属与作用域、类型、当前非敏感值及校验约束。客户端根据稳定标识在本地翻译目录
中查找标签与说明。对于客户端尚不认识的扩展设置，可携带默认英文标签与说明作为回退。
动态选项中的模型名、provider 名及其他标识保持原样，不做翻译。

服务端还应下发客户端对每个可见设置项的有效权限：
**只读**或**可写**。无读取权限的设置不下发。凭据只展示已配置/未配置状态或不透明引用，
不下发密钥原文。

选项值分为两种：

- **静态选项：** 随快照下发，例如固定枚举。
- **动态选项：** 描述中指定向服务端查询选项的入口，例如可用模型、工具或依赖账号的选项。
  按需请求，必要时支持分页与搜索；发现过程可能需要访问外部 provider。
  不应在握手时执行所有动态选项查询。

设置写入和动态选项查询都必须在服务端授权，不能依赖客户端 UI 是否禁用，也不能因重放旧请求
绕过校验。快照和写入请求携带配置版本，以便拒绝过期修改并要求刷新。写入响应或后续变更事件
更新显示值及有效权限。下发快照是 UI 契约，不能替代服务端授权。

### 4.7 模型来源、role 选择与策略表达

设计提案；保留 omp 的模型 role，并增加来源命名空间。provider 和模型配置可能属于客户端，
也可能属于服务端（agent）。`/models` 应明确区分双方来源，避免同名 provider 被合并成含义
不清的条目。建议默认优先级为：

```text
client:* > server:*
```

这里的 `server` 是协议中 agent 侧的来源名称，不是在 `client`、`agent` 之外增加第三种
运行角色。先解析请求的模型 role，再在该 role 的合格候选中优先选客户端模型，其次选服务端
模型。完整标识包含来源、provider、model；显式选择则固定该完整标识。客户端配置只提供候选，
不代表获准使用凭据。客户端候选必须仍在线、已获当前会话授权、可通过执行/provider 中继路径
访问（§10），并满足该 role 的要求。这是来源优先级，不代表请求失败后自动换 provider 重试；
断连和回退行为必须明确，因为切换来源可能改变费用及数据流向。

考虑借鉴 ACL/IAM 风格，用主体、操作、资源、效果和可选的会话条件表达设置访问及模型使用
权限。授权与有序的模型来源选择分开表达。以下仅为 cloud-pi 语法草案，不承诺兼容 AWS 或
阿里云的策略格式：

```json
{
  "statements": [
    { "effect": "allow", "actions": ["settings:read"], "resources": ["server:settings/*"] },
    { "effect": "allow", "actions": ["settings:write"], "resources": ["server:settings/model/*"] },
    { "effect": "allow", "actions": ["models:use"], "resources": ["client:models/*", "server:models/*"] }
  ],
  "modelSelection": { "sourceOrder": ["client:*", "server:*"] }
}
```

本提案的主体是策略所绑定的已认证身份；资源只在该身份已获授权的会话/连接作用域内解析。
未匹配的操作默认拒绝，显式拒绝优先；客户端策略不能授予服务端或凭据所有者禁止的访问权限。
设置可写需同时具备读取与写入权限；查询动态选项也需读取权限，并过滤未经授权的候选。
服务端将最终有效策略映射为每项设置的只读/可写描述。
策略字段名、资源语法、通配符匹配、持久化及委托机制仍需在实现前确定；示例只记录目标语义。

### 4.8 当前连接 demo

第一版传输 demo 已实现。在仓库根目录运行：

```sh
npm install
npm run build -w @cloud-pi/utils
npm run server -- start
# In another terminal:
npm run client
# In another terminal, stop the foreground server:
npm run server -- stop
```

`start` 在前台运行；不传子命令也会启动。默认监听 `127.0.0.1:10240`。
HTTP 与 WebSocket 共用端口：`GET /health` 检查 Harness，`GET /ui/` 返回构建后的 React Web 客户端（可用
`CLOUD_PI_WEB_DIST` 覆盖 bundle 路径），`ws://127.0.0.1:10240/` 接受 demo 连接。可覆盖监听与连接地址：

```sh
npm run server -- start --listen 0.0.0.0 --port 10241
npm run client -- --host ws://127.0.0.1:10241
npm run client -- --host wss://example.test/
npm run client -- server start
npm run client -- server stop
```

`--listen` 为绑定地址/主机名，`--port` 为 1 至 65535 的整数。
`CLOUD_PI_LISTEN`、`CLOUD_PI_PORT` 提供默认值，CLI 参数优先。
服务端诊断日志写入 `<agentDir>/logs`。设置 `CLOUD_PI_LOG_LLM=1` 后，
每次完整模型请求与最终响应会以 JSONL 追加到
`logs/llm.<date>.<pid>.log[.N]`；默认关闭，因为提示词和工具结果可能包含敏感项目内容。
客户端 `--host` 接受完整的 `ws://` 或 `wss://` URL，默认 `ws://127.0.0.1:10240`，
不用于本地 mock 管理命令。提供 `wss://` 服务需要由代理终结 TLS；demo 服务本身使用明文 HTTP/WS。

客户端 `server start` / `server stop` 是 **mock**：仅打印本地化提示，说明未来会查找服务端
可执行文件并调用命令，不改变进程，也不启动 TUI。当前真实启停使用 `npm run server`。
每个解析后的 agent 目录（默认 `~/.cloud-pi/agent`）管理一个实例。
进程通过 `server-instance-lock.sqlite` 中的独占 SQLite 事务持有所有权；崩溃后由
操作系统释放锁。该锁数据库应保留在磁盘上。权限为 0600 的 `server-instance.json`
通过原子替换发布，记录实例 ID、版本、PID、控制令牌/端口、启动状态，以及就绪后的
业务 URL。JSON 是发现元数据，不承担互斥锁职责。

`stop` 先通过独立 loopback 控制端口上经过认证的 `/info` 核对实例 ID、PID、版本，
再请求优雅关闭。即使业务端口绑定所有网卡，控制端口仍仅在本地监听；不向记录的 PID
发送信号。Ctrl+C、SIGTERM 共用清理流程，关闭 WebSocket 连接、HTTP 监听及 Harness。
启动和停止仅在持有所有权锁时回收新格式的过期注册；不会抢占忙锁。损坏的记录以及
无法验证的存活旧版本记录仍需人工检查。

agent 根目录默认是 `~/.cloud-pi/agent`。start、stop 均支持 `--agent-dir PATH`，
优先级为 `--agent-dir` > `PI_CODING_AGENT_DIR` > 默认目录，统一选择配置、凭据、模型、会话、
数据库和实例控制记录的根目录。相对路径基于启动工作目录解析。`--agent-dir` 在加载 dotenv
前生效，因此 `<dir>/.env` 可提供该 agent 的默认配置。client 配置固定在
`~/.cloud-pi/client`，不受该变量影响。

不同目录和端口可以运行独立实例（在不同终端中运行 start）：

```sh
npm run server -- start --agent-dir "$HOME/.cloud-pi/agent-a" --port 10240
npm run server -- start --agent-dir "$HOME/.cloud-pi/agent-b" --port 10241
npm run server -- stop --agent-dir "$HOME/.cloud-pi/agent-b"
```

停止时使用相同的 agent 目录即可，不需要业务端口。

TUI 独立于服务端启动，并按有界退避重连。认证后的 Chord `/chord` 已替代旧 JSON
hello 演示，原 WebSocket 路径明确返回升级错误。客户端本地模型/工具、租约及 durable
恢复规则见上方运行说明。

---

## 5. 客户端

所有客户端消费同一个会话视图模型，只有渲染不同。

| 客户端 | 渲染方式 | 说明 |
|---|---|---|
| 终端 | pi-tui 组件（`Editor`、`Markdown`、`SelectList`） | pi-tui 是 Node/Bun 库，不能跑在浏览器里 |
| Web | React（或同类），同样的视图模型 | 只能走 WS，无本地进程 |
| 桌面 | Electron 壳 + React（适配 DeepSeek Harness） | 安全 preload、托盘/更新/设置、通知与合作方联合品牌；本地模型（`model.invoke`）与本地 `pi-env` 工作区工具（`/env`） |
| 移动（未来） | React Native / WebView over WS | 复用同一套 `ConversationMessage` / `ContentBlock` 协议，无本地 `env.tunnel` |
| IM | 通过 adapter 投递渠道消息并接收回复 | Telegram/WeChat 等集成，按投递目标协商能力（§4.5） |

共享代码以 TS 包形式给出：`protocol`（记录类型）、`client`（命令关联、事件订阅）、`view-model`（事件 reducer），外加各平台的渲染层。

### 桌面端（Electron）方向：选择性参考 DSH

桌面端采用 **Electron + React + `electron-builder`**，参考 **DeepSeek Harness（`dsh`）**
而非 `opencode`（后者重度依赖 Bun、Effect 与 SolidJS）：

- **从 DSH 借鉴**：Electron 壳架构（`apps/desktop` 窗口/托盘/preload 隔离、`electron-builder`
  打包与签名流程）以及 React UI 组件与设计模式（`ui-primitives`、`ui-theme`、`ui-chat`、
  `ui-tool`、`ui-sidebar-*` 与用于附加合作方品牌槽位的 `ui-brand-official`）。
- **不引入的部分**：不搬运 Cordis 全插件运行时（`cordis.yml`、`script-realm` 及 60+ 个
  Cordis 客户端插件）。Electron 主进程直接复用 cloud-pi 自有的 `@cloud-pi/protocol`、
  `@cloud-pi/models`、`@cloud-pi/pi-ai-adapter` 与 `ClientExecutor`，React 渲染层直接消费
  强类型 `ConversationMessage` / `ContentBlock[]`。

### OpenTUI：记录在案的备选，不是当前方案

[OpenTUI](https://github.com/anomalyco/opentui)（Zig 原生内核 + React/Solid 渲染器、
flexbox、生产级 Diff/Code/表格组件）是唯一可信的替代客户端栈。若采用，终端客户端
建在 `@opentui/react` 上，与 web 客户端共享 React 写法和视图模型。代价：

- 复用 pi `modes/interactive`（约 22k 行，经会话门面）这条路没了：终端 UI 重写，
  “体验与本地 pi 一致”（§1 目标 5）放弃；
- `engines.node >= 26.4` 与内核的 Node 24 基线分叉；`.hpkg` 安装规则要为 `client`
  target 增加 runtime 维度。

只在下列触发条件之一成立时切换——记录在案，让它是决策而不是漂移：

1. 阶段 0 发现门面的 UI 差集（§4.3）修补成本超过重写估值；
2. web 客户端先行落地，且团队接受放弃终端一致性。

---

## 6. 会话、placement 与移交

### 6.1 是共存，不是两个进程

pi 的会话文件是 append-only JSONL，**没有跨进程锁**。两个进程写同一个文件会写坏它。所以规则是：**一个会话任何时候只有一个持有它的 pi 进程。**“本地和云端同时可用”指的是一个内核 + 路由到两地的工具，不是两个内核共享一份 transcript。

### 6.2 工具 placement

每次工具调用带一个 placement。默认 placement 来自工具在 harness 包里的声明；会话的 placement 授权权决定实际允许什么。

| 工具类别 | 典型 placement |
|---|---|
| 工作区上的 read/edit/write/grep/bash | `remote`（工作区在服务端） |
| 需鉴权的 CLI（`gh`、`gcloud`）、本地 docker daemon、本地浏览器、本地文件 | `local` |
| 依赖用户机器身份的一切 | `local` |

桌面客户端自己执行 `local` 工具，把结果作为工具结果送回同一份 transcript。这是真实的功能边界而非便利项：不少 CLI 与鉴权流程只能在开发机上跑通。

### 6.3 移交流程

本地 → 云端：

1. 排空：无在飞工具调用，等到 `agent_settled`。
2. 文件对账：仅存在于本地的修改必须在下一次 read 之前进入服务端工作区（见 §7）。
3. 收权：会话 placement 授权权变为 `remote`，`local` 工具转为不可用，客户端停止执行它们。
4. 继续：云端 pi 进程持有同一份 transcript，会话文件格式不变。

云端 → 本地是反向流程，额外一步：本地客户端必须装了同一（或兼容）harness，否则声明为 `local` 的工具缺失。因此移交应当校验包集合并可不匹配时拒绝。

未定（见 §11）：transcript 里已出现的本地路径如何命名空间化；模型后续引用的 `local` 工具结果怎么办。

---

## 7. 文件系统

默认：工作区在服务端；工具在那里跑；编辑器通过挂载查看。

| 机制 | 用途 | 取舍 |
|---|---|---|
| `rclone mount`（SFTP 后端指向网关） | 在 VS Code/Finder 里浏览、比对服务端文件 | 搜索延迟高、fs 事件不可靠、无 inotify → LSP 与 watcher 退化 |
| `sshfs`/其他 FUSE | 同上 | 同上 |
| 同步（mutagen/rsync/watch） | 用本地 fs 语义真正编辑 | 需要冲突策略；两份拷贝 |
| 只让 agent 在服务端编辑，或 VS Code Remote over SSH | 完全不挂载 | 需要能 SSH 进会话容器 |

设计立场：**挂载用于审阅，编辑走同步或 Remote。不要把远程挂载当本地盘使。** 会话级 diff 视图直接从 transcript 出（工具结果里就有改动内容），更便宜且永远正确。

---

## 8. Harness 构建服务与 `.hpkg`

### 8.1 产物形态

一份声明式 manifest，一次构建，多个 target。包结构刻意像 deb：

```
mypkg-1.4.0.hpkg
├── manifest.toml        # id、版本、semver 依赖、签名
├── payloads/
│   ├── skills/          # SKILL.md 树
│   ├── prompts/         # 斜杠命令
│   ├── extensions/      # 服务端 pi 扩展（.ts）
│   ├── client/          # 客户端渲染组件（§4.3）
│   ├── mcp/             # MCP server 配置 + 内置 server
│   ├── config/          # models.json、settings、keybindings、themes
│   └── bin/             # 可执行文件
└── CONTROL              # 安装规则
```

`manifest.toml` 里的安装规则要覆盖设计需要的两个轴：

```toml
[[install]]
target = ["server", "client"]     # 装到哪里
arch   = ["linux/arm64"]          # 二进制适用的架构
path   = "bin/foo"                # 载荷来源
mode   = "executable"

[[install]]
target = ["server"]
path   = "skills/review"
into   = "skills/"                # 落到 harness 的 skills 目录
```

### 8.2 构建服务

`hbs build ./harness.toml` 解析依赖图、校验签名与哈希，产出下列之一：

- **服务端**：Docker 镜像 —— 基础层（pi + 网关）+ 已安装载荷。摘要不可变；部署 = 拉指定 digest。
- **客户端**：自包含二进制（终端）或 app bundle（electron/tauri）。同一套包，只取 `target = client`。

不可变性规则：

- 构建出的 harness 内部记录完整的已解析依赖树与内容哈希（产物里的 lockfile）。
- 运行时不安装任何东西。网关只读挂载镜像。
- 用户定制走 overlay，绝不写进镜像（§9）。
- 回滚 = 跑上一个 digest。

### 8.3 记忆与知识在 harness 之外

harness 镜像只承载**能力**（skills、工具、MCP 接线、配置）。知识与记忆是独立的、可变的服务，会话启动时挂载。三层分离，三种生命周期：

| 层 | 内容 | 可变性 | 所在 |
|---|---|---|---|
| Harness | skills、工具、MCP 接线、配置 | 不可变，digest 锁定 | 镜像（§8.2） |
| 记忆服务 | 摘要、教训、runbook、recap；raw 层与注入层 | 可变，自有生命周期 | 外接服务 |
| 会话 | transcript、工具结果 | append-only | 会话文件 |

为什么切分要严格：

- **消掉不可变性矛盾。** 写入不经过任何构建。按 digest 升级镜像不碰记忆：不重放、不随镜像版本化，记忆的死活与任何 harness 发布解耦。
- **挂载点即权限边界。** 面向业务的实例 = 同一镜像 + 只读、`external` 可见性的记忆层 + 不挂开发凭据；内部会话挂读写、全可见层。内部服务与外部服务是挂载 profile 的差别，不是两套系统。
- **记忆的 schema 是镜像的隐式 API。** skills 和 prompt 假设记忆“长什么样”。`.hpkg` manifest 声明所需的记忆接口版本（`[memory] api = 2`），`hbs` 构建时校验；服务内部可演进，只要读接口兼容。
- **晋升在服务内部，不在构建里。** raw → 注入层的晋升管线（含反馈规则：很少被复用、常被仓库现状推翻的条目自动退出注入名单）是记忆服务的内部机制，与 `hbs` 没有构建时耦合。

运维注意：记忆服务是团队不可再生的资产。镜像随时可以从包重建，记忆不能。它需要备份与可用性关注——起步时最简存储即可（SQLite 够用，oh-my-pi 的 `mnemopi` 后端是参照形态）；检索需求确实超出 SQL 之前不引入向量检索。

### 8.4 免 fork 合作方定制、多端打包与自动更新

合作方和团队必须能够在**不 clone / fork cloud-pi 源码**的前提下，装配并发布自己的定制版本，覆盖
**服务端**、**CLI（TUI）**、**桌面端（Electron）**以及未来的**移动端**：

- **声明式品牌与资源清单（`cloud-pi.brand.yaml`）**：统一声明 `appId`、`productName`、
  `cliName`、合作方 Logo/图标资源、主题覆盖、默认服务端地址、预置 `skills/`、服务端/客户端工具插件
  （服务端工具通过 `pi-durable` 扩展注册；客户端工具通过协议 `tool.invoke` 执行）、按平台架构
  组织的外部二进制/脚本（`bin/${platform}-${arch}/`，运行期前置注入子进程 `PATH`）以及自定义
  自动更新源。
- **以 `cloud-pi` 为核心的附加式品牌（Co-branding）**：`cloud-pi` 始终作为强产品心智保留
  （参照 `client-tui` 中 `Welcome` 组件的呈现方式），合作方名称、Logo、图标、主题与默认连接
  地址通过注入的 `BrandConfig` 附加叠加。
- **免源码编译装配**：通过官方发布的 `@cloud-pi/packager` CLI 将合作方资源、`brand.json` 与预置
  载荷注入预编译好的官方底座产物中（基于 `electron-builder` 重打包桌面端、打包 CLI 分发包，或生成
  服务端 Docker overlay 镜像）。
- **按安装方式路由的自动更新**（参照 `oh-my-pi` 的 `update-cli.ts` / `npm-registry.ts` 与
  `opencode`）：更新器先识别当前可执行文件/CLI 的安装来源，再按合作方配置的更新源委托给对应管理器：

| 安装方式 | 识别方式 | 更新策略 |
|---|---|---|
| **npm / pnpm / yarn** | 可执行路径位于全局 `npm prefix -g` / `node_modules` shim 下 | 从 `.npmrc`（含 scoped registry 与鉴权 token）或品牌配置解析源，调用包管理器升级（`npm i -g <pkg>@latest`），不直接覆写文件 |
| **Homebrew** | 解析路径指向 `brew --prefix <formula>` / `Cellar` | 委托 `brew upgrade <tap>/<formula>`，不直接修改 Cellar |
| **安装脚本 / 独立二进制** | 独立可执行文件，不属于任何包管理器前缀 | 从配置的发布源下载带签名与校验和的新版本二进制并原子替换 |
| **Nix / mise / 系统包管理器** | 检测到不可变 store 或版本管理器 shim | 提示新版本并输出对应管理器的升级命令，不原地修改 |
| **Electron 桌面端** | 打包后的桌面应用 | 通过 `electron-updater` 对接品牌配置的更新源（`latest.yml` / `latest-mac.yml`）并校验签名 |
| **移动端（未来）** | 应用商店 / 企业 MDM 包 | 走品牌清单配置的商店或企业 MDM 分发渠道 |

---

## 9. 一台云上的多用户

团队成员连接同一台服务器。harness（框架、包携带的 skills 等）对所有人一致；用户之间的差异不能互相泄漏。

两个机制：

1. **身份** — 鉴权得到 user id，绑定到每个会话、写入会话元数据，并决定该会话可以使用谁的凭据。共享一个 `gh` token 是策略决定，不是技术默认值。
2. **overlay 文件系统** — 只读镜像层 + 每用户可写层：

```
   /skills         合并视图
   ├── image:  harness 包（§8）        ← 只读，全员相同
   └── user/<id>/skills/               ← 可写，仅此用户
```

prompts、extensions、config（`models.json`、keybindings、themes）同理。会话目录本来就已按用户分开。实现选项：每会话容器的 overlayfs（隔离强，需要特权配置）、bind-mount + 搜索路径（弱但简单 —— pi 本来就从多个目录发现资源）、或 resource-loader 钩子（最干净：pi 的 `ExtensionContext` 暴露资源路径，且资源可重新发现）。

建议：先用 bind-mount + 每用户目录优先级，因为 pi 的资源发现本来就是分层的；overlayfs 留给网关对 `bash` 本来就该做的容器级隔离。

---

## 10. LLM 访问反射回客户端

某些部署无法从服务端直连 LLM provider（内网隔离、服务端无 key、用户本地跑 `llama.cpp`）。此时客户端的 provider 端点必须能被服务端内核使用。

设计：**做 provider 隧道，不改协议。**

```
pi 内核 → http://127.0.0.1:PORT/v1/...   （云端主机上）
              │  经已有的 WS 反向隧道
              ▼
         客户端 → localhost:8080（llama.cpp / LM Studio / 任意 OpenAI 兼容端点）
```

pi 无需改代码：在 `models.json` 里把 provider 的 baseUrl 指向那个回环地址即可。隧道是网关的一个功能（`pi-tunnel`），并且复用已认证的连接。

要点：

- 流式响应是长连接，隧道不能缓冲，必须传递 abort。
- 客户端的凭据现在要为服务端发起的工作付费。**每会话 token 预算**和一个显式的“允许 provider 中继”开关是必需项，不是可选项。
- 延迟敏感：server→client→local model 每轮 token 流多一跳。本地模型可接受；高 RTT 的托管模型很差。
- 反向情形（服务端 key → 客户端内核）走同一段代码，在“客户端无法直连 provider”时同样有用。

---

## 11. 未决问题

刻意未定：

1. **移交后的 transcript 污染。** 本地工具结果引用了服务端不存在的路径。是命名空间化（`local:/Users/...`）、移交时拷进工作区、还是接受悬空引用让模型自己重新发现？
2. **客户端扩展 UI 契约。** §4.3 里 `client/` 载荷还是空的：包的客户端那一半实现什么 API？能不能沙箱化？
3. **每用户/每主机的会话并发上限。** 一会话一 pi 进程意味着按连接数计量的内存、FD、模型配额。
4. **密钥归属。** provider key 放客户端 keychain、服务端 vault，还是由网关按需下发？这直接影响 §10。
5. **离线模式。** 客户端自带内核不连服务端（同样的会话文件、没有网关）——以现有分层成本很低，但会让行为分叉。
6. **跟踪哪个 pi。** 上游在动，fork 有 rebase 成本。倾向于在 pi 之上做层叠（扩展、包、网关），而不是给它打补丁。
7. **记忆晋升判据。** 什么信号把 raw 条目晋升进注入层（复用率、与仓库现状的冲突），以及如何自动检测过期。反馈规则是自动沉淀不退化为噪声的唯一保障（§8.3）。

---

## 12. 路线图

每个阶段都以“可用”收尾。

**阶段 0 — 协议验证。** 一个客户端：pi-tui 前端驱动 `pi --mode rpc` 子进程走 stdio，不涉及网络。验证视图模型与“footer 缺失”这个问题。
*这是全计划中性价比最高的一项。*

**阶段 1 — 远端内核。** 网关加 WS + 鉴权 + 保活 + 重连同步；终端客户端把传输从 stdio 换成 WS。单用户，一连接一会话。此时你就拥有了远程开发。

**阶段 2 — harness。** `.hpkg` manifest、`hbs build` 出服务端镜像、带 target/arch 的安装规则。按 digest 可复现部署。客户端二进制此阶段仍手工构建。记忆始终外接（§8.3），且可以先于云端独立验证：外挂存储 + prompt 注入，在纯 pi 上就能跑。

**阶段 3 — placement + 移交。** 桌面壳里的本地工具执行、placement 路由、带文件对账的移交流程。未决问题 1 在这一阶段定案。

**阶段 4 — Web 客户端。** 同一视图模型，React 渲染。只走 WS（无本地工具）。文件审阅用挂载或服务端 diff 视图。

**阶段 5 — 多用户。** 身份、每用户 overlay、配额、跨用户的会话列表。

**阶段 6 — provider 隧道。** 从客户端反向转发 OpenAI 兼容端点到服务端。

Web 与移交的先后可以按痛点调换；但“没有桌面壳就不可能移交”，所以阶段 3 通常会把 electron/tauri 的工作提前。

---

## 13. 从两边各取什么

主体是 pi。以下是从 oh-my-pi 引入的候选项，但**只取思路不取代码** —— 它是 Bun-only fork（`engines.bun`、其 agent 包里上千处 `Bun.*` 调用、`bun:sqlite`、发布物是 Bun 编译的单文件二进制），无法靠 import 移植：

| 来自 oh-my-pi | 为何在本项目重要 | 移植形态 |
|---|---|---|
| 模型 role（`modelRoles`，含 `vision` role 与 `read img?q=`） | 让服务端的纯文本模型也能回答图片问题 | 一个设置项 + 一个路由辅助函数 |
| idle recap + `session_recaps` 日志 | 会话寿命长于人时很有价值；recap 可成为跨会话记忆 | 独立扩展或进内核 |
| 记忆后端（`local`、`sharpshooter`、`mnemopi`） | 外接记忆服务的形态与纪律（§8.3） | 参考 + 重新实现 |
| skills、`sandbox`/VM 工具、MCP 运行时 | 正好对应 harness 包的载荷类型 | pi 已有，接进 `.hpkg` 即可 |
| 显式的 history/viewport 渲染契约 | 仅当终端客户端需要长会话保真时才相关 | 参考，不搬代码 |
| status-line 预设、charts、sparkline | RPC 通道传不了的客户端呈现 | 在客户端重新实现 |

刻意**不引入**：Bun 运行时（pi 的 Node 基础让客户端更可移植，终端客户端还要跑在纯 Node 上）、TSP 原生后端、厚重的复用器兼容层、TUI 重写。

---

## 14. 实现前值得一读的材料

- pi：`docs/rpc.md`、`docs/rpc-extension-ui.md`、`docs/json.md`、`docs/virtual-models.md`、`docs/packages.md`、`docs/sdk.md`、`docs/containerization.md`
- pi-tui：`packages/tui/README.md`（组件契约、宽度规则、焦点/IME）
- oh-my-pi：`docs/tui-core-renderer.md`（history/viewport）、`src/config/model-roles.ts`、`src/session/idle-maintenance.ts`、`docs/memory.md`（后端形态、注入纪律）
- 传输参考：ttyd 与 gotty（WS-to-PTY，即我们要拒绝的方案，对照看）、VS Code Remote（§7 的编辑模型）
- opencode（`anomalyco/opencode`）：本项目目标的架构在生产规模上的验证——agent 内核
  作为 HTTP+SSE 服务，TUI/web/desktop 都是纯客户端（本地 TUI 也走 HTTP 连接）；
  `packages/client` 的 service ensure/发现/handoff 与 identity 配对流程是 `cloud-pi up`
  的参照。OpenTUI（`anomalyco/opentui`）是它的终端库，也是 §5 记录在案的备选。

## License

MIT
