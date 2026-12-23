# 服务端

`@cloud-pi/server` 负责运行 `pi-durable` Harness、SQLite 存储（`<agentDir>/server.sqlite`）、鉴权 `/chord` WebSocket RPC、二进制 `/env` `@earendil-works/pi-env` 隧道、`/health` 健康检查、`/auth/ws-ticket` 换票接口以及可选的 `/ui/` 静态 Web UI 托管。

## 启动与停止

```sh
export CLOUD_PI_SERVER_TOKEN="choose-a-development-token"
npm run server -- start
```

停止运行中的服务端：

```sh
npm run server -- stop
```

同一个 `--agent-dir` 同一时间只能由一个服务端实例独占锁定。

## 部署模式

### 1. 仅服务原生客户端（TUI / Electron）

TUI 与 Electron 直接通过 Node `ws` 携带 `Authorization: Bearer` 连到 `/chord`：

```sh
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start
```

### 2. 开启内置 Web UI（`/ui/`）

```sh
npm run build -w @cloud-pi/client-web
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --serve-web
```

### 3. 对接外部静态部署的 Web UI（CORS）

将 `apps/client-web/dist` 独立部署到 Cloudflare Pages 或本地 Vite 开发服务器时：

```sh
CLOUD_PI_SERVER_TOKEN="your-dev-token" npm run server -- start --cors-origin "https://your-web.example.com"
```

## 运行时与 LLM 交互日志

所有服务端日志均输出在 `<agentDir>/logs/`。通过 `CLOUD_PI_LOG_LLM` 控制 LLM 请求/响应 JSONL 记录级别：

- `off`（默认）：关闭。
- `logical`：记录逻辑层的模型消息、返回结果与用量。
- `wire`：记录脱敏后的完整 HTTP wire 请求与响应（客户端模型也会将脱敏后的 HTTP trace 随流回传落盘）。

可选过滤与轮转控制环境变量：`CLOUD_PI_LOG_LLM_CONVERSATION`、`CLOUD_PI_LOG_LLM_MAX_MB`（默认 `20`）、`CLOUD_PI_LOG_LLM_MAX_FILES`（默认 `5`）。

## 从 `pi-durable` 1.7.0 升级到 1.11.0

1. 停止服务端并备份整个 `<agentDir>` 目录（包含 `server.sqlite`）。
2. 首次打开时，`pi-durable` 会自动将 SQLite 数据迁移到 schema v3。
3. Chord 链路协议从 v2 升至 v5，请同步更新服务端、TUI、Electron 与 Web 构建产物。
4. 自 `1.11.0` 起，原生客户端通过 `/env`（`env.tunnel`）上的 `@earendil-works/pi-env` 隧道执行工作区操作，取代此前的 `env.invoke`（`flushDir`）路径。
