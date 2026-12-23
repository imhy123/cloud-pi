# @cloud-pi/server

cloud-pi 持久化 Agent 服务端，提供鉴权 Chord RPC（`/chord`）、二进制 `@earendil-works/pi-env` 工作区隧道（`/env`）、健康检查（`/health`）、浏览器 WebSocket ticket 换取（`/auth/ws-ticket`）以及可选的内置静态 Web UI 托管（`/ui/`）。

## 从 pi-durable 1.7.0 升级

先停止服务端并备份整个 agent 目录（含 `server.sqlite`）。首次打开时，
pi-durable 会自动将 SQLite 数据迁移到 schema v3。回滚时应停服并恢复升级前的备份。

Chord 链路协议从 v2 升至 v5，握手要求版本一致。请同时更新服务端、
TUI、headless、Electron 和 Web 构建产物，并刷新已打开的浏览器页面。
cloud-pi 的消息封装版本仍为 1。自 `1.11.0` 起，原生客户端通过 `/env`
（`env.tunnel`）上的 `@earendil-works/pi-env` 隧道执行工作区操作，取代此前的
`env.invoke`（`flushDir`）路径。

## 快速启动

```sh
export CLOUD_PI_SERVER_TOKEN="choose-a-dev-token"
npm run server -- start
```

停止本地运行的实例：

```sh
npm run server -- stop
```

## CLI 启动参数

用法：

```sh
cloud-pi-server [start [options] | stop] [--agent-dir PATH]
```

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--listen <host>` | `127.0.0.1` | 监听地址（局域网或远程访问可设为 `0.0.0.0`）。 |
| `--port <port>` | `10240` | HTTP 与 Chord WebSocket 共用的监听端口（`1-65535`）。 |
| `--agent-dir <path>` | `~/.cloud-pi/agent` | 服务端数据目录（`server.sqlite`、`models.yml`、`logs/`），会话元数据与绑定均存储在 `server.sqlite` 中，对 `start` 和 `stop` 均生效。 |
| `-q`, `--quiet` | `false` | 关闭 `stderr` 结构化控制台日志镜像（滚动日志文件仍正常写入）。 |
| `--serve-web` | `false` | 按需开启内置 `/ui/` 静态 Web UI 托管。 |
| `--cors-origin <origins>` | *(空)* | 允许跨域接入的静态 Web SPA 来源（逗号分隔或 `*`，可重复指定）。 |

## 环境变量

### 核心与 HTTP / Web

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CLOUD_PI_SERVER_TOKEN` | *(必填)* | Chord 握手与 `POST /auth/ws-ticket` 使用的 Bearer 令牌。 |
| `CLOUD_PI_LISTEN` | `127.0.0.1` | 默认监听地址（`--listen` 优先）。 |
| `CLOUD_PI_PORT` | `10240` | 默认监听端口（`--port` 优先）。 |
| `PI_CODING_AGENT_DIR` | `~/.cloud-pi/agent` | 默认服务端数据目录（`--agent-dir` 优先）。 |
| `CLOUD_PI_SERVE_WEB` | `0` | 设为 `1`/`true` 开启 `/ui/` 静态 Web 托管。 |
| `CLOUD_PI_WEB_DIST` | `apps/client-web/dist` | 开启 `--serve-web` 时指向自定义静态构建产物目录。 |
| `CLOUD_PI_CORS_ORIGINS` | *(空)* | 允许跨域的来源列表（逗号分隔，例如 `https://web.example.com,http://localhost:5173`）。 |

### 运行时日志与 LLM 日志

所有日志文件均落在 `<agentDir>/logs/` 下。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CLOUD_PI_LOG_LEVEL` | `debug` | 文件日志级别（`error` \| `warn` \| `info` \| `debug`）。 |
| `CLOUD_PI_LOG_CONSOLE` | `1` | 是否向 `stderr` 镜像输出结构化日志（`0`/`false` 关闭，等价 `--quiet`）。 |
| `CLOUD_PI_LOG_CONSOLE_LEVEL` | `info` | 控制台日志级别（`error` \| `warn` \| `info` \| `debug`）。 |
| `CLOUD_PI_LOG_FORMAT` | `pretty`（TTY）/ `json`（管道） | 控制台输出格式（`pretty` \| `json`）。 |
| `CLOUD_PI_LOG_LLM` | `off` | 服务端 LLM JSONL 日志级别（`off` \| `logical` \| `wire`）。`wire` 模式下客户端隧道模型也会回传预脱敏的 HTTP wire 轨迹。 |
| `CLOUD_PI_LOG_LLM_CONVERSATION` | *(全部)* | 仅记录指定 `conversationId` 的 LLM 交互日志。 |
| `CLOUD_PI_LOG_LLM_MAX_MB` | `20` | 单个滚动 LLM 日志文件的最大体积（MiB）。 |
| `CLOUD_PI_LOG_LLM_MAX_FILES` | `5` | 最多保留的滚动 LLM 日志文件数。 |

## 常见启动示例

### 1. 供 TUI 与 Electron 客户端连接
TUI 和 Electron 均由 Node `ws` 带 `Authorization: Bearer` 直连 `/chord` 与 `/env`，**无需开启 `--serve-web` 或 `--cors-origin`**：

```sh
CLOUD_PI_LOG_LLM=wire CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start
```

### 2. 开启内置 `/ui/` Web 托管

```sh
npm run build -w @cloud-pi/client-web
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --serve-web
# 浏览器打开 http://127.0.0.1:10240/ui/
```

### 3. 配合外部静态部署或本地 Vite 开发服务器（CORS）

```sh
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --cors-origin "http://localhost:5173"
```
