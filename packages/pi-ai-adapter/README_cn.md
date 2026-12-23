# @cloud-pi/pi-ai-adapter

`@cloud-pi/catalog` / `@cloud-pi/models` 与已发布的 `@earendil-works/pi-ai`（`1.11.0`）
运行时之间的共享执行适配层，同时服务于 `@cloud-pi/client-tui` 与 `@cloud-pi/server`。

将该层独立于 `@cloud-pi/models` 之外，可以让仅需离线目录与配置管理的消费方保持零推理
SDK 依赖，同时确保客户端与服务端复用同一套执行策略。

适配层将 `google-interactions` 标为不支持，现有 Google API 的支持范围保持不变。

## 设计说明与启发来源

本包的多项核心设计受 `deepseek-harness` 的 `@deepseek-ai/dsh-llm-pi-ai` 适配器启发：

- **不可变 `Models` 快照**（`PiAiSnapshotStore`）：`pi-ai` 的
  `Models.streamSimple()` 在消费流时才惰性解析 provider。配置重载时构建全新的
  `Models` 集合并在流式调用入口捕获当次快照，可保证在途请求不受中途配置变更影响。
- **编译期升级防漂移门禁**（`CATALOG_API_DISPOSITION`、`PI_AI_API_DISPOSITION`）：
  同时对 `@cloud-pi/catalog` 与 `@earendil-works/pi-ai` 的 `KnownApi` 联合类型做
  `Record<KnownApi, ApiDisposition>` 穷举检查，上游升级新增未分类协议时会在 `tsc`
  阶段立即报错。
- **流式空闲超时看门狗**（`createIdleWatchdog`）：独立于总请求时长监控相邻 chunk
  间隔（默认 `120_000` ms，可通过 `CLOUD_PI_STREAM_IDLE_TIMEOUT_MS` 覆盖，`0` 表示
  禁用），上游挂死时立即中止底层连接。
- **结构化错误分类与重试收口**（`classifyModelError`、`parseRetryAfterMs`、
  `maxRetries: 0`）：关闭 SDK 内部隐式重试，将可见重试权统一交给 `pi-durable` 或上层
  调用方；并将 HTTP 状态码、`retry-after`、`request-id`、超时及传输异常归一化为脱敏的
  `ClassifiedModelError` 元数据。

## 支持的执行协议

- `openai-completions`
- `openai-responses`
- `anthropic-messages`
- `google-generative-ai`
- `google-vertex`
- `azure-openai-responses`

catalog 兼容策略（`extraBody`、`whenThinking`、`reasoningEffortMap`、`toolStrictMode`，
以及 OpenAI 线级字段 `reasoningContentField`、`requiresReasoningContentForToolCalls`、
`requiresAssistantContentForToolCalls`、`supportsToolChoice`）均按单次请求独立转换，
不修改共享 catalog 行。未知的显式 compat 字段会明确报错，不会静默忽略。无密钥
（`auth: none`）与 `authHeader: false` 端点仅剥离内部占位认证值，保留显式配置的自定义请求头。

## 导出清单

| 导出项 | 模块 | 说明 |
| --- | --- | --- |
| `createSingleModelExecution`, `createAdaptedProvider`, `toPiAiModel`, `apiStreams`, `createKeylessStrippingFetch`, `NO_AUTOMATIC_AUTH` | `src/adapter.ts` | 单模型与按 provider 分组的 `pi-ai` 适配器，凭证按请求惰性解析 |
| `PiAiSnapshotStore`, `buildPiAiModelsSnapshot`, `installSnapshotProviders` | `src/snapshot.ts` | 不可变 `Models` 快照仓库与转发 provider 注册 |
| `CATALOG_API_DISPOSITION`, `PI_AI_API_DISPOSITION`, `SUPPORTED_EXECUTION_APIS`, `isSupportedExecutionApi` | `src/drift-gate.ts` | 编译期协议防漂移门禁与运行时支持判断 |
| `assertSupportedCompat`, `extractPiAiCompat`, `applyOpenAIWireCompat`, `mergePayloadBody`, `supportedPiAiCompatKeys`, `OPENAI_WIRE_COMPAT`, `SPECIAL_COMPAT` | `src/compat.ts` | compat 校验与编码后请求体边界转换 |
| `createIdleWatchdog`, `resolveStreamIdleTimeoutMs`, `StreamIdleTimeoutError`, `DEFAULT_STREAM_IDLE_TIMEOUT_MS`, `STREAM_IDLE_TIMEOUT_ENV` | `src/watchdog.ts` | 流式逐 chunk 空闲超时看门狗 |
| `classifyModelError`, `parseRetryAfterMs` | `src/errors.ts` | 结构化模型错误分类与 `retry-after` 解析 |

## 使用示例

```ts
import {
	PiAiSnapshotStore,
	createIdleWatchdog,
	classifyModelError,
	installSnapshotProviders,
} from "@cloud-pi/pi-ai-adapter";
```

## 命令

- 构建：`npm run build -w @cloud-pi/pi-ai-adapter`
- 类型检查：`npm run typecheck -w @cloud-pi/pi-ai-adapter`
- 测试：`npm run test -w @cloud-pi/pi-ai-adapter`
- 产物冒烟：`npm run test:dist -w @cloud-pi/pi-ai-adapter`
