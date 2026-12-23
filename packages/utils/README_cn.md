# @cloud-pi/utils

cloud-pi 原创工具，区分跨平台与 Node 入口。
跨平台根出口仍独立于 vendored `@oh-my-pi/pi-utils`；Node 入口适配其 logger，
并提供独立的模型交换日志。

## 入口

- `@cloud-pi/utils`：跨平台、浏览器安全工具，导出日志脱敏（`src/redact.ts`）、运行时类型守卫（`src/guards.ts`）与对象合并/等价判断（`src/object.ts`）；不得依赖 `src/node/`。
- `@cloud-pi/utils/node`：Node 专用工具，包含原子文件写入（`atomic-file.ts`）、分层客户端配置与文件锁（`client-config.ts`）、目录与环境变量初始化（`dirs.ts`、`env.ts`）、上游 HTTP/SOCKS5 代理（`proxy.ts`）、诊断与 LLM 日志（`logger.ts`、`llm-log.ts`）以及二进制 `@earendil-works/pi-env` WebSocket 隧道桥接（`pi-env-tunnel.ts`：`bridgePiEnvSocket`、`createInMemoryPiEnvSocketPair`、`toBinaryBuffer`）；`browser` 导出条件为 `null`，支持该条件的浏览器打包器会拒绝误引用。

```ts
import { writeFileAtomicallySync } from "@cloud-pi/utils/node";

writeFileAtomicallySync("/path/to/config.yml", "providers: {}\n");
```

同步写入器从本项目原创实现 `packages/models/src/atomic-file.ts` 原样迁移。
它以 `0600` 权限创建同目录暂存文件，刷盘后重命名替换目标。已有目标会被覆盖；
覆盖策略与冲突检查由调用方负责。它不对父目录 fsync，也不承诺崩溃持久性。
根出口和跨平台工具不得导入 Node 工具，不依赖 tree shaking 使混合依赖图适用于浏览器。

## 应用目录与环境

应用从 `@cloud-pi/utils/node` 导入目录辅助与 `initializeEnvironment`，
不直接依赖 vendored pi-utils。

| 辅助函数 | 默认值 / 覆盖 |
| --- | --- |
| `getConfigRootDir()` | `~/.cloud-pi` |
| `getClientDir()` | `~/.cloud-pi/client` |
| `getAgentDir()` | `~/.cloud-pi/agent`；由 `PI_CODING_AGENT_DIR` 覆盖 |

agent 覆盖移动整个根目录：配置、凭据、模型、会话、数据库和实例控制记录。
client 路径忽略 PI/OMP 目录和 profile 变量；应用不解析 `PI_CONFIG_DIR`、
`OMP_PROFILE` 或 `PI_PROFILE`。目录辅助接受 `home`、`env`、`cwd`，便于隔离宿主/测试。

`initializeEnvironment({ role: "client" | "agent" })` 显式加载 dotenv，
每个环境对象只初始化一次。已有非空值优先，其后依次为项目 `.env`、角色 `.env`、
公共配置 `.env`、home `.env`；`roleDir`、`configDir` 可显式覆盖来源目录。
agent 角色跟随 `getAgentDir()`，client 使用客户端目录。导入工具不会加载 dotenv。
应用启动器使用 Node 解析器；vendored telemetry 与子 shell 策略保留在迁移库内部。
浏览器安全根入口仍保持隔离。

生产代码目前读取的应用环境变量：

| 变量 | 含义 |
| --- | --- |
| `CLOUD_PI_PORT` | 服务端默认端口，`--port` 优先 |
| `CLOUD_PI_LISTEN` | 服务端默认绑定地址，`--listen` 优先 |
| `CLOUD_PI_LOG_LLM` | `off` / `logical` / `wire`（或真值）控制完整模型交换日志 |
| `CLOUD_PI_UPSTREAM_PROXY` | 客户端连接服务端 WebSocket 的 HTTP/HTTPS/SOCKS5 代理地址 |

## 日志

`configureLogging({ directory })` 将共享诊断日志指向应用目录。
`createLogger(scope)` 返回带作用域的 `error`/`warn`/`info`/`debug` 方法，
`withLogContext` 为回调内写出的每条记录附加字段，`flushLogging()` 立即刷盘。
Node 入口把级别、上下文和格式化委托给 vendored omp logger；以后替换为
cloud-pi 自己的 sink 时无需改调用点。诊断日志默认使用
`cloud-pi.<date>.<pid>.log` 命名。`filenamePrefix` 指定滚动诊断日志写入与清理时使用的前缀。
前缀以 ASCII 字母或数字开头，其余字符也可使用下划线和连字符。

模型交换日志独立且默认关闭：

```ts
import { configureModelExchangeLog, flushModelExchangeLog } from "@cloud-pi/utils/node";

configureModelExchangeLog({ directory: "<agentDir>/logs", enabled: true });
```

每次模型调用先写一条 `request`（完整上下文与 allowlist 后的 options），
再写一条 `response`（最终 assistant 消息，或错误、取消、超时、关闭原因）。
文件为 JSONL，命名 `llm.<date>.<pid>.log[.N]`，32 MiB 轮转，保留 5 个。
记录立即刷盘，崩溃时仍能保留在途请求。服务端仅在 `CLOUD_PI_LOG_LLM`
为真时开启。

完整模型流量包含用户代码、文件内容和命令输出。共享环境不要默认开启；
日志目录以 `0700` 创建。

## 开发

```sh
npm run test -w @cloud-pi/utils
npm run typecheck -w @cloud-pi/utils
npm run build -w @cloud-pi/utils
npm run test:dist -w @cloud-pi/utils
```

产物检查覆盖文件替换、根入口的浏览器打包，以及 browser 条件下拒绝 Node 入口。

[SOURCES.json](./SOURCES.json) 记录本包的 cloud-pi 原创文件，无外部上游基线。
