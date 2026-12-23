# oh-my-pi 适配记录

斜杠命令框架以 oh-my-pi tag `v18.18.7`、commit
`e325ffc73ab86e03bdd20a91b77d8e2b3964c906` 为基线。下表本地路径相对于本应用，
上游路径相对于 `packages/coding-agent/src/`。每个适配文件均有来源头。

| 本地文件 | 上游文件 | 变更与原因 |
| --- | --- | --- |
| `src/slash-commands/types.ts` | `slash-commands/types.ts` | 保留元数据、解析结果及本地执行结果。用 `clearTranscript`、`showSettings`、`quit` 替换 session/settings/ACP/TUI 运行时；省略本地命令不需要的图标、动态描述和异步处理器。 |
| `src/slash-commands/helpers/parse.ts` | `slash-commands/helpers/parse.ts` | 保留 `parseSlashCommand`、`parseSubcommand` 的上游解析行为；移除 scope/usage/error 辅助函数，使用本地类型。 |
| `src/slash-commands/builtin-completions.ts` | `slash-commands/builtin-completions.ts` | 保留通用子命令补全、静态/子命令行内提示及共用辅助函数和选项。移除模型、MCP、路径相关依赖，使用本地类型和 `@cloud-pi/tui`。 |
| `src/slash-commands/builtin-registry.ts` | `slash-commands/builtin-registry.ts` | 通过工厂注入命令定义；保留名称/别名索引、通用补全转换及分发。用同步客户端处理器替换 omp 命令聚合、会话适配、协作和插件操作；在此处理提交文本首尾空白，代替 omp 输入控制器的预处理。 |

新增客户端代码：

- `src/slash-commands/builtin-client.ts` 定义 `/clear`、`/settings`、`/quit`，描述在客户端启动时翻译一次。
- `src/main.ts` 将注册表接入现有 TUI 补全器与提交回调。`/clear` 仅清空本地 transcript；
  `/quit` 与 Ctrl+C 共用欢迎动画、外观轮询及 TUI 的清理逻辑。
- `packages/common/src/i18n/client-messages.ts` 提供 TUI 文案；共享本地化文本、
  错误和 i18n 引擎位于 `@cloud-pi/common`。
- `src/i18n/locale.ts` 根据传入偏好创建 locale；`main.ts` 显式加载设置后再创建它，不提供 setter 或变更订阅。横幅在构造时
  接收提示文本，已删除未使用的语言切换 setter。
- `test/slash-commands.test.ts` 验证解析、分发、清空范围、本地化补全/搜索、别名和通用提示函数。

- `src/settings/store.ts` 参考 `coding-agent/src/config/settings.ts` 的 YAML 配置，
  适配 Node、客户端共享文件、校验及原子写入；省略 agent/项目配置层。
- `src/settings/definitions.ts` 校验并转换 `settings.json` 中统一的分类、分组和设置，`src/settings/controller.ts`
  将其连接到存储与主题。
- `src/tui/components/settings-selector.ts` 参考 `tui/src/overlays/settings-selector.ts`
  的终端设置列表及全屏交互，实现语言、亮暗主题；其他设置展示为只读 mock。分类和状态
  文案已本地化；mock 标签与描述保留上游英文。
- `src/settings/settings.json` 保存提取自上游 `coding-agent/src/**/*.ts`
  设置注册声明的 mock 元数据。
- `test/settings.test.ts` 验证存储、错误处理和面板。

TUI `SettingsList` 增加可选的搜索文案本地化接口。不包含 coding-agent 配置系统、
文件命令加载器、ACP 分发器或 omp 内置命令处理器。

`src/settings/bindings.ts` 负责语言回退、主题发现及保存后的效果。控制器消费通用定义
和 provider 回调，组件负责动态选项菜单的加载、空结果、错误及取消。

`src/cli-options.ts` 解析临时 `--language` 覆盖；`main.ts` 暴露 `startClient`，
由 CLI 传入启动选项，不修改配置文件。

应用宿主目录与 dotenv 启动现由 `@cloud-pi/utils/node` 提供；
`src/settings/store.ts` 使用 `getClientDir()` 构造默认路径。应用源码/依赖不再直接
引用 vendored pi-utils；TypeScript 别名仅保留用于解析迁移库源码中的上游导入。

## Durable 客户端运行时（新增）

- `src/connection/chord.ts`：连接认证后的 Chord 端点（`/chord`）与二进制 `/env`
  `pi-env` 隧道（支持 HTTP/SOCKS5 上游代理），持有 runtime/conversation 引用，传输不进入
  UI 组件。
- `src/runtime/executor.ts`：运行 pi-ai provider 流（`model.invoke`）并管理经由
  `bridgePiEnvSocket` 桥接至 `/env` 的本地 `@earendil-works/pi-env` 守护进程
  （`localDaemon()`），替代原有的手写 `NodeExecutionEnv` `env.invoke` 分发器；负责
  操作取消、隧道生命周期与销毁。
- `src/runtime/headless.ts`：生产 headless 入口，供独立进程端到端测试使用，不是
  伪模式。
- `src/chat/controller.ts`：以聚合的 `ActiveSession` 管理活跃连接、附件、已提交视图、
  pending 状态、重连退避与 abort；`src/chat/view-parser.ts` 将协议层不透明
  `view`/`entries` 的 `unknown` 解析收拢为强类型 `ChatEntry`（`test/view-parser.test.ts`）。
  `src/models/providers.ts` 将配置的 catalog 模型通过不可变快照适配到已安装 pi-ai provider。
- `src/models/{service,client-id}.ts`：选择第一个已配置 chat 模型并持久化非秘密
  客户端身份。
- `src/main.ts`：渲染已提交条目；离线、未配置或未附加时以本地化说明禁用远程提示。
  `/clear` 仅清本地显示；`/abort` 取消 durable 运行与客户端工作。
- `src/tui/{transcript-blocks,assistant-message,tool-renderer,chat-frame-provider}.ts`：通过
  `TUI.setFrameProvider()` 与 `HistoryBatch` 确认握手将已提交历史退休到终端原生
  scrollback，并与独立可变实时区（`live`、`pending`、`error`、本地提示与底部输入区）
  分离；沿用 omp 的 `separatorRows` 块间空行规则，实现按块助手渲染（`thinking` 暗色斜体预览、
  `markdown`/`text` 走 `Markdown`、`tool_call` 走 `renderStatusLine` 避免被 Markdown 吞掉符号）、
  基于 `@cloud-pi/tui/render` 的 `framedToolCard` 可折叠工具输出卡片与错误态高亮，以及
  `Ctrl+O` 展开/折叠重放（`test/chat-frame-provider.test.ts`、`test/transcript-blocks.test.ts`）。
- `src/tui/status-line/`：合并服务端与本地状态快照，在内置渲染器中实现基于真实可视宽度与优先级的裁剪，并支持可选自定义 JS 状态栏脚本（`test/status-line.test.ts`）。
- `test/models-service.test.ts` 与 `test/headless-entry.ts` 覆盖选择与独立进程测试
  入口。

## 运行时审查修正

`connection/`、`runtime/`、`models/`、`chat/` 下的 cloud-pi 新模块实现连接级取消、
有界有序的结果确认、稳定执行身份、无密钥/禁自动鉴权以及明确的 compat 转换。
它们通过 npm 使用 Chord/pi-ai/pi-durable 1.11.0，没有复制 p2 UI 代码。
历史分页、已提交 LiveDoc 展示及结果不确定输入的 requestId 由客户端 controller 管理；
身份通过完整临时文件的独占链接发布。`test/runtime-regressions.test.ts` 覆盖这些边界。
服务端持有 durable CodingTools 包装，实际副作用通过客户端本地 `@earendil-works/pi-env` 守护进程经 `/env` 执行。

### DeepSeek OpenAI 执行策略

新的执行适配层在 pi-ai 编码后的 payload 边界转换 omp 的
`reasoningContentField`、`requiresReasoningContentForToolCalls`、
`requiresAssistantContentForToolCalls` 与 `supportsToolChoice`。
这些策略既可能来自内置 catalog 默认值，也可能来自用户覆盖；不能仅因字段名不同，
就拒绝本可支持的 provider。本地 HTTP 回归使用内置 DeepSeek 模型，只配置凭据及
fixture URL 覆盖，验证 thinking、工具调用、推理内容回放及省略 tool choice。
连接成功后的执行环境附加错误与服务端不可用分别展示。

### 持久化消息 ID 规范化

pi-durable 1.10.0+ 将消息 ID 序列化为数字。客户端在展示边界将其转换为字符串键，
不能丢弃数字 ID，否则只有临时 LiveDoc 内容能显示，并在生成结束后消失。
控制器回归测试现使用数字 ID，验证部分输出转为正式记录后仍保留；
真实 Chord/pi-durable 集成测试还验证两轮用户提问与回答均能持续展示。
