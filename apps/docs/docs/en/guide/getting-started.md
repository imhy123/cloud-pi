# Getting Started

This guide walks through installing dependencies, building workspace packages, starting the durable server, and attaching TUI, Electron, or Web clients.

## Prerequisites

- **Node.js `>= 24.0.0`** (plain Node.js; no Bun runtime required)
- **npm** workspaces

## Install & Build

From the repository root:

```sh
npm install
npm run build
```

`npm run build` compiles `@cloud-pi/protocol`, `@cloud-pi/utils`, `@cloud-pi/catalog`, `@cloud-pi/models`, `@cloud-pi/pi-ai-adapter`, `@cloud-pi/tui`, `@cloud-pi/client-web`, and `@cloud-pi/client-electron` in dependency order.

## Configure a Model

Native clients (`client-tui`, `client-electron`, `headless`) read `~/.cloud-pi/client/models.yml` and run model calls locally. A minimal config uses three lines:

```yaml
# ~/.cloud-pi/client/models.yml
providers:
  opencode-go:
    apiKey: OPENCODE_GO_API_KEY
```

Model selection picks the first chat row of the first configured provider in `@cloud-pi/models` composition order.

Browser (`web`) sessions use the server's `<agentDir>/models.yml` (default `~/.cloud-pi/agent/models.yml`).

## Start the Server

Set a bearer token and start `@cloud-pi/server`:

```sh
export CLOUD_PI_SERVER_TOKEN="choose-a-development-token"
npm run server -- start --agent-dir /tmp/cloud-pi-agent --listen 127.0.0.1 --port 10240 --serve-web
```

- `--serve-web` is optional and serves the built Web SPA at `/ui/`.
- Stop a running server with:

```sh
npm run server -- stop --agent-dir /tmp/cloud-pi-agent
```

## Connect Clients

### Terminal UI (`client-tui`)

```sh
CLOUD_PI_SERVER_TOKEN="choose-a-development-token" npm run client -- --host ws://127.0.0.1:10240
```

List or resume sessions owned by your `clientId`:

```sh
CLOUD_PI_SERVER_TOKEN="choose-a-development-token" npm run client -- --list-sessions --host ws://127.0.0.1:10240
CLOUD_PI_SERVER_TOKEN="choose-a-development-token" npm run client -- --resume 1 --host ws://127.0.0.1:10240
```

### Electron Client (`client-electron`)

```sh
npm run client:electron
```

Enter the server URL (`http://127.0.0.1:10240`) and token in the connection screen. The main process runs models and tools locally using `~/.cloud-pi/client`.

### Web Browser (`client-web`)

When `--serve-web` is enabled, open `http://127.0.0.1:10240/ui/`, or pass direct-connect parameters in the hash fragment to skip the setup form:

```text
http://127.0.0.1:10240/ui/#server=http://127.0.0.1:10240&token=choose-a-development-token
```
