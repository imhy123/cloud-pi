# 修改记录

## 基线与清单

基线：`oh-my-pi` **v18.18.7**，提交
`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`，配置来源为
`packages/coding-agent/src/config`，另提取 TUI 模型选择器的纯解析器。
[SOURCES.json](./SOURCES.json) 是逐文件权威清单：来源、上游路径、提交、上游
SHA-256 以及 verbatim/adapted/new 分类。TypeScript 源码带匹配头部；
不带头部的工具也记录在清单中。

在与 cloud-pi 同级的 `oh-my-pi` 检出（或设置 `OH_MY_PI_DIR`）下运行
`npm run audit:upstream -w @cloud-pi/models`。默认只读，`--write` 才重写。

## 运行时与构建

- `package.json`：cloud-pi 包身份、Node 24 engines、tsup/Vitest 脚本以及
  显式声明的 workspace/解析器依赖。
- `src/config-file.ts`：以 `jsonc-parser`/`yaml` 替代 Bun JSONC/YAML；由共享
  `@cloud-pi/utils/node` 写入器发布文件；路径显式传入，
  不再默认使用 agent 目录；空 YAML 归一为 `{}`。解析/schema 诊断省略源码片段及
  非法值，日志不记录原始解析异常。
- `src/models-config-schema-bundle.ts`、`src/models-config-schema.ts`：保留上游
  schema 定义和归一逻辑，按需适配 catalog 类型导入。
- `src/models-config.ts`：catalog `Api`/`ModelSpec` 类型及显式配置文件工厂替代
  agent 默认单例。
- `src/custom-models.ts`：改用 catalog 类型/导入和提取的纯解析器，不依赖 TUI。
- `src/model-patch.ts`：catalog 类型/导入；以 `node:util` 的 `isDeepStrictEqual`
  替代 `Bun.deepEquals`。
- `src/registry.ts`：聚焦适配 `model-registry.ts`，保留配置组合，不引入其
  session/auth/settings/extension 闭包。先调用上游 `mergeDiscoveredModel`，
  再合并自定义模型/modelOverrides，使 provider 策略也覆盖新发现的模型；
  清除 eager headers 前保留原值。
- `src/model-string.ts`：从上游 `packages/tui/src/overlays/model-selector.ts`
  提取纯解析器，分类为 adapted。
- `src/resolve-config-value.ts`：可取消的 Node 子进程替代 `executeShell`/`ptree`，
  使用 vendored env/dir/abort 辅助。POSIX 取消进程组，Windows 使用 taskkill；
  共享命令直到最后一个消费者取消后才终止。
- `src/model-provider-discovery.ts`：改用 catalog 导入；AuthStorage/OAuth 账号
  辅助留给宿主实现。
- `src/model-discovery.ts`：catalog 类型/导入、`process.env`、仅发现用的 bearer
  辅助及 Apple 可用性宿主接口替代 pi-ai 依赖。
- `src/index.ts` 为新增：显式公共出口。原本地原子写入器移至
  `packages/utils/src/node/atomic-file.ts`；config-file 引用 `@cloud-pi/utils/node`，
  不改变迁移写入语义。
- 构建：tsup 输出 ESM 与声明；vendored utils/omptype 被打包，utils/node、catalog、
  YAML、JSONC 解析器保留为显式声明的外部依赖。

## 工具与宿主集成

- `apps/client-tui/src/models/service.ts` 为新增：提供客户端配置/缓存路径，
  管理 registry 生命周期，并本地化脱敏诊断。启动时在环境初始化后离线加载，
  退出时销毁 registry。
- `scripts/provenance.mjs` 与 `scripts/test-dist.mjs` 为 cloud-pi 新增工具。
  共享来源审计按实际内容比较全部文件类型，包括 Markdown、JSON、生成/无头部源码
  及许可证。

## 行为与兼容边界

- 配置/缓存路径显式传入，发现流程不回退 agent models.db。内置 manager 保留
  凭据隔离命名空间；配置发现按类型、端点及凭据哈希隔离缓存。
- provider headers 在联网边界解析，返回/缓存模型保留惰性解析。内置请求仅向
  provider 同源地址附加用户 headers，不发送给元数据回退站点。
- 缓存不存 headers/API key；快照不含原始 key、headers 或命令文本；
  `resolveRequestAuth` 是 registry 返回凭据的边界。
- reload 取消旧工作并拒绝旧配置代次的结果；dispose 取消 HTTP 与凭据消费者，
  不误杀其他消费者仍需要的共享命令。
- `model-registry.ts` 仅保留配置组合部分；排除 AuthStorage、OAuth 登录/刷新、
  API registry、settings、session 所有权、attestation、provider SDK 与 mirror。
- `auth: oauth` 仅解析/塑形，不认证；`transport: pi-native` 仅元数据，不实现网关协议。
- 特殊 OAuth/账号展开 provider（`google-antigravity`、`google-gemini-cli`、
  `openai-codex`）没有内置 manager，缺少所需宿主能力时刷新报告
  `discovery.unavailable`；Apple Foundation Models 缺少桥时报告
  `discovery.unsupported-capability`。
- 不内置 `api-key-resolver.ts`、`model-resolver.ts`、`settings.ts`、
  `model-settings.ts`、`compaction-threshold.ts` 及扩展/auth 闭包；本包不实现推理、
  pi-durable 适配、客户端/服务端交换及 `/models` UI。

## 测试

未复制上游测试文件。新的 Vitest 覆盖依据 coding-agent 上游测试所体现的行为契约：

- `config-file.test.ts`：缺失/空配置、yml/yaml 优先级、JSON 迁移、显式 JSONC、
  不重写、解析错误。
- `schema.test.ts`：内置仅 key、自定义约束、API/kind/限制、完整
  compat/thinking/transport/Bedrock、未知键。
- `composition.test.ts`：覆盖优先级、深合并、自定义模型、显式 false/零值、
  headers、同 id 替换。
- `resolve-config-value.test.ts`：环境/字面量、大小写、延迟/缓存命令、失效、
  header 分层、惰性加载。
- `opencode-go.test.ts`：仅 key 加载/路由、认证 fixture 发现、权威 roster、
  刷新后 reasoning compat、缓存持久化与凭据隔离。
- `discovery.test.ts`：配置 OpenAI 模型列表、失败回退、超时、刷新后覆盖、
  端点隔离、不支持能力。
- `lifecycle.test.ts`：导入无副作用、reload 删除定义、dispose 中止。
- `apps/client-tui/test/models-service.test.ts`：缺失/非法配置不抛错、本地化
  诊断、客户端路径。
- `test/review-regressions.test.ts`：新增八项回归，覆盖诊断脱敏、provider 覆盖、
  惰性 headers、元数据站点隔离、reload 代次、命令取消及共享命令消费者。
- discovery/产物 fixture 使用标准 `Headers` 接口检查请求头；产物冒烟覆盖
  构建后 ESM 与声明文件。
- 不使用真实凭据或在线 provider；OpenCode fixture 对 models.dev 回退请求返回 404。
  开发验证使用 Node 26，未验证最低 Node 24 及 Windows 进程树取消。

## 数据、文档与许可证

- 不向本包另复制模型快照或 KDL 规则树，由 catalog 统一管理。
- `LICENSE` 保留上游 MIT 声明并增加 cloud-pi 贡献者版权，因此分类为 adapted。
- 提取的 registry/解析器在头部及 `SOURCES.json` 中保留上游路径，不标为原创新文件。
- README 与修改记录描述当前移植及其例外，中英文版本保持相同结构与文件清单。

- `src/registry.ts`：请求鉴权增加显式 keyless/authHeader 策略，供执行器保留无密钥与
  禁止自动鉴权头的语义；仍为惰性请求边界，不改变离线加载行为。
