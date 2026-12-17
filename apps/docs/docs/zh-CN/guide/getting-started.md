# 快速开始

本指南介绍如何安装依赖、构建工作区产物、启动持久化服务端，并接入 TUI、Electron 或 Web 客户端。

## 环境要求

- **Node.js `>= 24.0.0`**（纯 Node.js 运行，不依赖 Bun 运行时）
- **npm** workspaces

## 安装与构建

在仓库根目录执行：

```sh
npm install
npm run build
```

`npm run build` 会按依赖顺序编译 `@cloud-pi/protocol`、`@cloud-pi/utils`、`@cloud-pi/catalog`、`@cloud-pi/models`、`@cloud-pi/pi-ai-adapter`、`@cloud-pi/tui`、`@cloud-pi/client-web` 与 `@cloud-pi/client-electron`。

## 配置模型

原生客户端（`client-tui`、`client-electron`、`headless`）读取 `~/.cloud-pi/client/models.yml`，并在本地执行模型调用。最小三行配置即可使用：

```yaml
# ~/.cloud-pi/client/models.yml
providers:
  opencode-go:
    apiKey: OPENCODE_GO_API_KEY
```

模型选择会取 `@cloud-pi/models` 组合顺序中第一个已配置 provider 的第一个 chat 模型行。

浏览器（`web`）会话使用服务端 `<agentDir>/models.yml`（默认为 `~/.cloud-pi/agent/models.yml`）。

## 启动服务端

设置鉴权 token 并启动 `@cloud-pi/server`：

```sh
export CLOUD_PI_SERVER_TOKEN="choose-a-development-token"
npm run server -- start --agent-dir /tmp/cloud-pi-agent --listen 127.0.0.1 --port 10240 --serve-web
```

- `--serve-web` 为可选参数，用于在 `/ui/` 托管已构建的静态 Web SPA。
- 停止运行中的服务端：

```sh
npm run server -- stop --agent-dir /tmp/cloud-pi-agent
```

## 连接客户端

### 终端界面（`client-tui`）

```sh
CLOUD_PI_SERVER_TOKEN="choose-a-development-token" npm run client -- --host ws://127.0.0.1:10240
```

列出或恢复当前 `clientId` 名下的会话：

```sh
CLOUD_PI_SERVER_TOKEN="choose-a-development-token" npm run client -- --list-sessions --host ws://127.0.0.1:10240
CLOUD_PI_SERVER_TOKEN="choose-a-development-token" npm run client -- --resume 1 --host ws://127.0.0.1:10240
```

### Electron 客户端（`client-electron`）

```sh
npm run client:electron
```

在首次连接界面填入服务端地址（`http://127.0.0.1:10240`）与 token。Electron 主进程会直接使用 `~/.cloud-pi/client` 在本地执行模型与工具。

### Web 浏览器（`client-web`）

开启 `--serve-web` 后可直接访问 `http://127.0.0.1:10240/ui/`，或在 hash 参数中传入直连信息跳过首次配置页：

```text
http://127.0.0.1:10240/ui/#server=http://127.0.0.1:10240&token=choose-a-development-token
```
