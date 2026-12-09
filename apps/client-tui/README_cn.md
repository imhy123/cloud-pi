# @cloud-pi/client-tui

终端客户端显示 pi-durable 已提交记录与流式进度，并在本地执行选中模型和
read/write/edit/bash。它通过认证后的 Chord `/chord` 连接 durable 服务端；provider
凭据与工作区不离开本进程。

执行 `npm install` 后，在仓库根目录运行：

```sh
npm run build   # 协议与包输出
CLOUD_PI_SERVER_TOKEN=token npm run client -- --host ws://127.0.0.1:10240
npm run client -- --version
npm run client -- --language zh-CN
npm run typecheck -w @cloud-pi/client-tui
npm run test -w @cloud-pi/client-tui
```

客户端复用 TUI 示例的 TypeScript loader，直接运行源码。

## 模型与连接

`~/.cloud-pi/client/models.yml` 选择 `@cloud-pi/models` 组合顺序中第一个已配置
chat 模型。配置缺失/非法、缺 token 或服务端不可用时，TUI、设置与草稿仍可用，但
以本地化说明禁用远程提示。共享持久化 `clientId` 保存在 `~/.cloud-pi/client/client.yml`
的 `common.clientId`（与 Electron 在跨进程文件锁下共享），每次启动以 `${clientId}.tui.${pid}`
作为运行时 `instanceId`。每个附件持有其所在会话的独占租约，重连会推进该会话的 epoch。

终端诊断日志滚动写入 `~/.cloud-pi/client/logs/cloud-pi-tui.<DATE>.<PID>.log`。

## 斜杠命令

输入 `/` 浏览命令，通过编辑器的补全按键选择。名称保持英文，描述及描述搜索
使用 `src/i18n/locale.ts` 在启动时选择的语言。横幅与命令共用此只读 locale，
语言变更需重启客户端生效。

| 命令 | 行为 |
| --- | --- |
| `/clear` | 仅清空显示的 transcript，保留欢迎横幅和编辑器，不删除服务端或持久化的对话数据。 |
| `/abort` | 取消当前 durable 运行、provider HTTP 请求与客户端 shell 工作。 |
| `/quit` | 停止欢迎动画、终端外观轮询和 TUI，然后退出。Ctrl+C 使用同一个退出函数。 |
| `/settings` | 打开全屏设置面板。`Language` 提供 `English` 和 `中文（简体）`，保存后重启生效。 |

四个命令均不接受参数。未知命令以及 `/clear extra` 等带参数调用仍作为普通文本。
命令区分大小写，分发时忽略首尾空白。不注册 `/language` 命令。

命令框架适配自 oh-my-pi v18.18.7，详见
[PATCHES.md](./PATCHES.md) 和 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。

## 客户端配置

客户端共享 `~/.cloud-pi/client/client.yml`（包含 `common`、`tui`、`electron` 配置段），
可选的 `~/.cloud-pi/client/client.tui.yml` 对同名 YAML 路径优先级更高。`common.language`（或
`tui.language` 覆盖）接受 `en` 或 `zh-CN`；`tui.theme.dark` 和 `tui.theme.light`
分别选择暗色和亮色主题。语言未设置时使用系统语言，无法匹配时回退英文。所有保存操作在
`.client.yml.lock` 排他锁下通过局部 AST 补丁与原子重命名执行，保留未知字段、注释及其他客户端配置段
（已在 `client.tui.yml` 中覆盖的键会回写到 `client.tui.yml`）；文件格式错误时不会覆盖，请先修复文件。
默认暗色主题为 `titanium`、亮色主题为 `light`。服务端配置独立。面板还展示 omp 设置的只读 mock 项，
仅语言及亮/暗主题实际生效；mock 项的标签与描述目前保留上游英文。

设置声明包含静态选项或动态 provider 名称。选项分别保存实际值及本地化标签/描述。
`label.messageKey` 和 `description.messageKey` 显式指定翻译；不提供 key 的语言名称保持原文。`configPath`
独立用于查找宿主的读写绑定，与 i18n 无关。动态 provider 接收取消信号；关闭菜单
会取消请求并忽略延迟结果。宿主绑定与 provider 位于 `src/settings/bindings.ts`。

`--language en` 或 `--language zh-CN` 仅对本次启动覆盖已保存语言，不写回配置。
优先级：命令行参数、配置、系统语言、英文。

## 运行时恢复细节

每条 WebSocket 拥有自己的附件；断开会取消 provider/shell 工作及等待中的 RPC。
重连使用新 epoch，但保留持久化客户端/模型身份。实时显示读取已提交的 `pi.live`；
历史分页并保留超过实时窗口的旧记录。提交结果不确定时保留 requestId，并恢复编辑器
文本供手动重试；确认该输入前拒绝不同文本。`common.clientId` 在 `.client.yml.lock` 下原子初始化并发布。
模型执行支持无密钥鉴权、禁止自动鉴权，以及按请求转换 thinking/extraBody；
不支持的显式 compat 在附件建立前明确报错。

源码启动仍会读取 protocol 的构建入口；服务端还会读取 utils 的构建入口。
因此安装后需要构建一次，修改这些包后需要重新构建，并非每次启动都要构建。
