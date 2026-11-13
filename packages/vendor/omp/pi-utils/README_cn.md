# @oh-my-pi/pi-utils（内置副本）

私有 Node.js workspace，内置 `oh-my-pi` `packages/utils` 中
`@cloud-pi/tui` 与 `@cloud-pi/catalog` 共用的依赖闭包。包名保持上游身份，
使保留的 `@oh-my-pi/pi-utils` 导入无需改写。

- 基线：`oh-my-pi` 标签 `v18.18.7`，提交 `e325ffc73ab86e03bdd20a91b77d8e2b3964c906`。
- 清单：`src/` 以及包元数据和许可证文件；见 `SOURCES.json`。
- 排除项：依赖原生模块、进程监管、提示词或 AI 运行时的无关上游工具不在
  此闭包内。精简后的 `src/index.ts` 只导出保留模块。
- 移除 Bun：`src/bun-compat.ts` 提供保留源码所需的最小 Bun 能力；构建产物
  不依赖全局 Bun shim。
- 身份：`APP_NAME`/配置根为 `cloud-pi` / `~/.cloud-pi`；`VERSION` 与
  `USER_AGENT` 保持上游包版本，以免改变 TUI 行为。

构建（workspace 顺序）：`npm run build -w @oh-my-pi/pi-utils`。
测试：`npm run test -w @oh-my-pi/pi-utils`。
来源审计：`npm run audit:upstream -w @oh-my-pi/pi-utils`。

## 显式宿主初始化

导入 utils 或 catalog 不会加载 `.env` 或清理 `process.env`；`$env` 实时反映已有
环境。需要 omp 启动加载行为的宿主，应在读取应用配置前显式调用一次：

```ts
import { initializeEnvironment } from "@oh-my-pi/pi-utils";

initializeEnvironment({ role: "client" }); // or role: "agent"
```

`role` 选择 `client` 或 `agent`（兼容默认值为 `agent`）。
文件优先级从低到高：`~/.env`、`~/.cloud-pi/.env`、
`~/.cloud-pi/<role>/.env`、工作目录的 `.env`；已有非空进程环境变量优先于全部文件。
不加载另一角色的目录。`cwd`、`home` 覆盖项目与 home dotenv 目录。
`configDir` 仅覆盖公共 dotenv 目录及 client 的基目录：client 使用
`<configDir>/client`，不受 `PI_CODING_AGENT_DIR` 影响。agent 使用 `getAgentDir()`，
保留上游 `PI_CODING_AGENT_DIR`、profile、XDG 解析规则，不受 `configDir` 覆盖。
`roleDir` 可显式覆盖任意角色目录。
重复初始化忽略。客户端和服务端 CLI 在动态加载应用前初始化；示例源码 preload
只安装运行时加载支持。导入 catalog 不初始化环境；其生成 CLI 显式选择 `agent`。

TODO：后续评估保留的上游 `APP_URL`（`https://omp.sh/`）、工具包 `VERSION`
与 `USER_AGENT`（`omp/<version>`），核实网关归属和 provider 兼容要求后再调整。
应用路径、名称和日志文件名复用 `APP_NAME`。

SQLite 默认使用宿主 busy timeout（无界面 1 秒、交互式 5 秒）。
`openSqliteDatabaseSync` 对 BUSY/LOCKED 最多尝试 4 次，可覆盖 `busyTimeoutMs`、
`maxAttempts` 和 `retryDelayMs`。初始化回调可能重试，应使用事务保护部分写入，
不要在其中执行外部副作用。
