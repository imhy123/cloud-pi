# @cloud-pi/models

cloud-pi 的 omp 兼容模型配置包。基线：`oh-my-pi` **v18.18.7**
（`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`）。

本包读取上游 `models.yml` 结构、校验配置、组合内置与自定义模型、延迟解析凭据，
并执行显式发现。它**不**实现推理、OAuth 登录/刷新、auth-gateway 传输、
pi-durable 模型适配、客户端/服务端模型交换或 `/models` 界面。

## 路径与优先级

宿主显式传入路径；本包绝不默认使用 agent 目录。

| 用途 | 客户端默认值 |
| --- | --- |
| 模型配置 | `~/.cloud-pi/client/models.yml` |
| YAML 回退 | `~/.cloud-pi/client/models.yaml`（仅当 `.yml` 不存在） |
| 发现缓存 | `~/.cloud-pi/client/models.db` |

与 `.yml` 同目录的旧 `models.json` 在不存在 YAML 时首次加载会迁移。迁移为
原子写入、仅所有者权限（`0600`），保留旧文件且绝不覆盖已有 YAML。显式
`.json`/`.jsonc` 路径直接读取，不迁移。

配置缺失是合法的，表示仅使用内置模型；空 YAML 同样合法。合法文件不会被重写。
非法文件不会被部分应用：registry 仅提供内置模型并报告结构化诊断。

## 配置

根键为 `providers`，没有 `client`/`client-tui` 包装。

内置 provider 只需凭据：

```yaml
providers:
  opencode-go:
    apiKey: OPENCODE_GO_API_KEY
```

`apiKey` 与其他配置值一样解析：优先大小写精确的非空环境变量，否则使用字面量；
`!command` 则延迟到显式凭据探测/发现时才执行。内置 `api`、`baseUrl`、`models`、
路由与发现默认值来自 `@cloud-pi/catalog`。

自定义 provider 保留完整上游结构：

```yaml
providers:
  local-gateway:
    baseUrl: http://127.0.0.1:11434/v1
    api: openai-completions
    auth: none
    headers:
      X-Client: cloud-pi
    models:
      - id: local-model
        name: Local Model
        input: [text]
        contextWindow: 32768
        maxTokens: 8192
        compat:
          supportsReasoningEffort: false
    modelOverrides:
      local-model:
        name: Local Model Override
        headers:
          X-Model: local-model
```

schema 保留 provider/model `baseUrl`、`headers`、`authHeader`、
`auth: apiKey | none | oauth`、`models`、`modelOverrides`、引用继承、
variant/alias 选择器、思考词汇（含旧 `minLevel`/`maxLevel`/`levels`）、
tokenizer、限制、价格、Bedrock 字段、`remoteCompaction`、
`transport: pi-native` 元数据以及声明的 compat 结构
（`supportsReasoningEffort`、`whenThinking`、路由、`extraBody` 等）。
未知根键忽略；未知 compat 键保留并作为诊断报告。

`modelRoles`、`enabledModels` 与 provider 选择顺序属于上游 `config.yml`，
不迁移到 `models.yml`。

## 组合顺序

离线加载按 provider 组合：

1. 内置 catalog 行；
2. provider 级覆盖（`baseUrl` 作用域、headers、compat、transport、
   remote compaction、Bedrock 请求元数据）；
3. 显式缓存路径中兼容的发现行；
4. 同 id 自定义定义替换内置行；
5. 新自定义模型；
6. `modelOverrides` 与 variant/alias 重新绑定；
7. 配置发现策略（LiteLLM、llama.cpp URL 规范化）。

显式 `false`、零价格、显式限制和自定义 headers 优先。headers 以惰性
resolver 保留，模型对象和快照中不出现已解析值。在线刷新在同一静态切片上
运行 catalog manager，然后重新应用自定义模型与 `modelOverrides`，因此用户
配置仍然优先。权威 roster 会删除仅内置的 id，但保留配置的自定义模型。

## 凭据与脱敏

`resolveConfigValue` 保留上游时序：

1. `!command` 延迟；
2. 其他字符串先做大小写精确环境变量查找，再使用字面量；
3. 环境/字面量值保持实时；成功命令结果缓存，失败有退避，可显式失效。

加载、卡片/提示检查、日志、离线缓存读取和快照绝不执行命令。命令仅在
`resolveRequestAuth`、显式在线刷新或未来请求边界执行。命令通过 Node 子进程
运行，使用上游 10 秒超时、输出裁剪、POSIX 进程组终止，并可由 registry
dispose 取消。

快照只含模型元数据：不含 `apiKey`、原始 `Authorization`、命令文本或命令输出。
`resolveRequestAuth(model)` 是面向未来执行器的显式凭据 API，可返回 API key
与已解析 headers。

`auth: oauth` 仅保留上游请求塑形元数据，不会登录。`transport: pi-native`
是元数据，未实现网关协议。未来宿主可通过 `CredentialHost` 注入存储/OAuth
凭据。

## 生命周期

```ts
import { ModelsRegistry } from "@cloud-pi/models";

const registry = new ModelsRegistry({
  configPath,
  cachePath,
  fetch,                 // 可选：测试或宿主 fetch
  credentialHost,        // 可选：存储/OAuth 宿主
});

await registry.load();   // 仅离线；不执行命令、不联网、不创建目录
registry.snapshot();     // 脱敏 provider/model 元数据
registry.models();       // 带惰性 header resolver 的构建行
await registry.refresh({ providers: ["opencode-go"] }); // 显式在线
registry.dispose();      // 中止未完成的 HTTP 刷新
```

导入包不产生 I/O；构造不产生 I/O。`load()` 读取显式配置与缓存并构建快照。
在线刷新是显式调用，不会阻塞客户端启动。

## 发现与缓存

内置 `@cloud-pi/catalog/provider-models` descriptor 用于 provider 专属发现，
包括按凭据隔离的 `opencode-go` roster 与按 id 的 OpenAI/Responses/Anthropic/
Google 路由。配置的 `discovery` 使用 catalog 的协议实现（`ollama`、
`llama.cpp`、`lm-studio`、`openai-models-list`、`proxy`、`litellm`、
`apple-foundation-models`），而非通用 `/models` 调用。

缓存行只写入显式 `cachePath`，绝不使用 agent 缓存。内置凭据作用域 provider
按凭据/端点隔离；配置发现按类型、端点与凭据隔离，且不存储秘密。刷新失败或
过期时回退到内置/缓存行并报告结构化诊断。

cloud-pi 缺少的平台能力（例如 Apple 端侧桥）会产生
`discovery.unsupported-capability`，不会静默返回空成功。特殊内置 provider 的
OAuth 账号展开仍属于宿主能力。

## 兼容性表

| 区域 | 状态 |
| --- | --- |
| omp `models.yml` schema、校验、旧格式迁移 | 支持 |
| 内置 provider 仅 key 覆盖 | 支持 |
| 自定义 provider/model、baseUrl/api/auth/headers | 支持 |
| 完整 compat/thinking/价格/限制/Bedrock/remote compaction 字段 | 可解析并参与组合 |
| `modelOverrides`、alias/variant 选择器、深合并 | 支持 |
| 环境变量/字面量/`!command` 时序与缓存 | 支持 |
| 离线内置 + 缓存组合 | 支持 |
| 显式 API-key/无 key 发现（`opencode-go`、配置协议） | 支持（注入 fetch） |
| 凭据/端点缓存隔离 | 支持 |
| OAuth 登录/刷新、存储凭据数据库 | 宿主相关，未实现 |
| `transport: pi-native` 网关执行 | 仅元数据 |
| LLM 推理与 pi-durable Models 桥 | 未实现 |
| `/models` TUI、模型浏览器、provider 编辑器 | 未实现 |
| 客户端/服务端模型或密钥交换 | 未实现 |

## 开发

```sh
npm run typecheck -w @cloud-pi/models
npm run build -w @cloud-pi/models
npm run test -w @cloud-pi/models
npm run test:dist -w @cloud-pi/models
npm run audit:upstream -w @cloud-pi/models
```

上游适配见 [PATCHES_cn.md](./PATCHES_cn.md)，逐文件清单见
[SOURCES.json](./SOURCES.json)。

reload 取消旧的刷新/凭据消费者并拒绝旧结果；dispose 在命令无其他消费者时终止其进程。
诊断和日志不包含 YAML 源码片段及非法字段值。
