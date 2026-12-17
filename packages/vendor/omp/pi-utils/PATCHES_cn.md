# 修改记录

基线：`oh-my-pi` `v18.18.7`（`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`）
的 `packages/utils`。未列出的文件为逐字副本；`SOURCES.json` 记录每个文件的
哈希与类型。

- `index.ts`：针对 TUI + catalog 闭包的精简入口，而非完整上游 barrel。
- `dirs.ts`：通过默认 JSON 绑定读取包清单；`APP_NAME` 与默认配置根改为
  `cloud-pi` / `.cloud-pi`，`APP_URL` 改为 `https://cloud-pi.com/`；Windows 路径
  辅助改为本地 `natives-path.ts`，不再依赖 `@oh-my-pi/pi-natives`。
- `logger.ts`：滚动日志默认使用 `APP_NAME`（`cloud-pi`），与
  `dirs.ts:getLogPath()` 保持一致。宿主可设置写入和清理共用的文件名前缀。
  待执行的扫描按目录合并前缀，清理时按前缀、PID 和本地日期对文件分组。
- `env.ts`：以 `process.env` 替代 `Bun.env`；dotenv 加载、环境清理和目录刷新
  仅在显式、幂等的 `initializeEnvironment(options?)` 中执行。导入不修改环境。
  `index.ts` 导出初始化函数和路径选项。
- `sqlite.ts`：基于 `node:sqlite` 重写，仅保留 catalog 模型缓存所需的打开、
  初始化、损坏恢复与错误码判断；恢复宿主 busy timeout（无界面 1 秒、交互式
  5 秒），打开/初始化遇到 BUSY/LOCKED 最多尝试 4 次，使用有上限的指数退避。
  宿主可设置 `busyTimeoutMs`、`maxAttempts` 和 `retryDelayMs`。仍省略原生锁
  shim、WAL 检查点和抢救扫描。持续争用会抛出错误，不当作损坏处理。支持
  `DatabaseOptions.create === false` 在打开前拒绝不存在的文件，且 `transaction()`
  对 `ROLLBACK` 加 `try/catch`，避免自动回滚覆盖原始异常。
- `tls-fetch.ts`：`wrapFetchForExtraCa` 为透传；Node 在进程启动时应用
  `NODE_EXTRA_CA_CERTS`。
- `fetch-retry.ts`：保留上游重试/提示逻辑；仅 Bun 的 `timeout` 请求扩展被
  接受但忽略。
- `temp.ts`：`Bun.gc`/`Bun.sleep`/`Bun.sleepSync` 使用 Node 回退。
- `postmortem.ts`、`sanitize-text.ts`、`tab-spacing.ts`、`test-runtime.ts`、
  `which.ts`、`worker-host.ts`：Bun 全局能力来自 `bun-compat.ts`；
  `test-runtime.ts` 同时识别 `process.env.VITEST === "true"`。
- `stderr-guard.ts`、`yaml-config.ts`：沿用 TUI 内置树中的 Node 适配。
- `bun-compat.ts`、`natives-path.ts`：新增 Node shim（`bun-compat.ts` 的 `Glob`
  支持 `[...]` 字符类与嵌套 `{...}` 通配符，`which()` 在 Windows 下包含空后缀 `""`）。
- `mermaid-ascii.ts` 不属于本包：它依赖 TUI 的原生渲染 facade，位于
  `@cloud-pi/tui` 的 `src/compat/mermaid-ascii.ts`。

哈希相关缓存格式：替换 `Bun.hash` 为确定性 SHA-256 前缀后，catalog 指纹已
提升版本。

## 回归覆盖

- `test/env.test.ts`：导入无副作用、显式加载、优先级、环境清理和初始化幂等性。
  应用 CLI 入口显式初始化。
- `test/sqlite.test.ts`：原生锁等待、worker 争用和重试成功、有界 BUSY 失败及损坏
  恢复；不再静默放行空测试集。

- `env.ts` 保留显式初始化、上游 agent dotenv 来源（`getAgentDir()`），
  以及 `cwd`、`home`、`configDir`、`agentDir` 覆盖。client/agent 角色分流由
  应用工具负责，不加入 vendor。测试覆盖导入纯净性、优先级、agent 路径和幂等性。
- `dirs.ts` 保留 cloud-pi 默认路径、注释、名称、URL 和日志名，隔离迁移库与 omp
  安装；上游环境变量/profile 解析不变。保留版本与 User-Agent TODO。
