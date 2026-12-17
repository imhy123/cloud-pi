# CLI 与脚本

## 根目录 Workspace 脚本

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 按依赖顺序构建核心包、Web SPA 与 Electron 桌面壳 |
| `npm run typecheck` | 对全部 workspace 执行 TypeScript 类型检查 |
| `npm run test` | 运行格式排除测试、溯源测试及全部 workspace 单元测试 |
| `npm run test:dist` | 对库发布产物执行冒烟测试 |
| `npm run verify` | 依次执行 `typecheck`、`build`、`test` 与 `test:dist` |
| `npm run format` | 使用 Biome 格式化非 `verbatim` 文件（2 空格缩进、120 列宽） |
| `npm run format:check` | 只检查代码格式，不修改文件 |
| `npm run docs:dev` | 启动 Rspress 文档站本地开发服务器 |
| `npm run docs:build` | 构建静态文档站到 `apps/docs/dist` |
| `npm run docs:preview` | 本地预览已构建的文档站静态产物 |

## 服务端 CLI（`npm run server -- ...`）

用法：`cloud-pi-server [start [options] | stop] [--agent-dir PATH]`

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--listen <host>` | `127.0.0.1` | 绑定监听地址 |
| `--port <port>` | `10240` | HTTP 与 Chord WebSocket 监听端口 |
| `--agent-dir <path>` | `~/.cloud-pi/agent` | 服务端数据与日志目录 |
| `-q`, `--quiet` | `false` | 关闭 `stderr` 结构化日志输出 |
| `--serve-web` | `false` | 开启 `/ui/` 静态 `@cloud-pi/client-web` 托管 |
| `--cors-origin <origins>` | *(无)* | 允许外部静态 Web UI 跨域接入的 Origin |

## TUI 客户端 CLI（`npm run client -- ...`）

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--host <url>` | `ws://127.0.0.1:10240` | 服务端 WebSocket 地址 |
| `--proxy <url>` | *(未设置)* | `/chord` 上游 HTTP/HTTPS/SOCKS5 代理 |
| `--language <lang>` | *(自动)* | 覆盖当前进程语言（`en` \| `zh-CN`） |
| `--list-sessions` | `false` | 打印当前 `clientId` 名下的会话列表并退出 |
| `-c`, `--continue` | `false` | 自动恢复当前工作区最近一次会话 |
| `-r`, `--resume <id>` | *(未设置)* | 按会话 ID 恢复指定对话 |
| `-v`, `--version` | `false` | 打印客户端版本号并退出 |

## 常用环境变量

| 变量 | 作用范围 | 说明 |
| --- | --- | --- |
| `CLOUD_PI_SERVER_TOKEN` | 服务端 / TUI | 共享 Bearer 鉴权 token |
| `CLOUD_PI_LISTEN` / `CLOUD_PI_PORT` | 服务端 | 默认监听地址与端口 |
| `PI_CODING_AGENT_DIR` | 服务端 | 覆盖 `<agentDir>` 路径 |
| `CLOUD_PI_SERVE_WEB` / `CLOUD_PI_CORS_ORIGINS` | 服务端 | 启用 `/ui/` 托管与配置 CORS 白名单 |
| `CLOUD_PI_LOG_LLM` | 服务端 | LLM 交互日志级别（`off` \| `logical` \| `wire`） |
| `CLOUD_PI_UPSTREAM_PROXY` | TUI / Electron | Chord WebSocket 上游代理地址 |
| `CLOUD_PI_ELECTRON_DEVTOOLS` | Electron | 启动后自动打开独立 DevTools（`1`/`true`） |
