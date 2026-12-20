# Renderer 模型请求装配

本模块是 Renderer 发起模型生成请求的唯一装配边界：从 `model-configuration` 的公开合同与共享用途规则解析模型和思考强度，再通过 shared 的本地 Backend HTTP 客户端发送请求、消费 SSE 流并交付结果。它不拥有模型配置状态、Provider SDK 或 Backend Agent loop；AI 调用分类与总约束见 [`docs/development/ai-calls.md`](../../../../docs/development/ai-calls.md)。

公开入口是 `@app/model-inference`，全部使用 TypeScript 编写，不保留手写 `.d.ts`。通用 HTTP/会话刷新与无模型选择规则的 Ollama 发现继续留在 shared；`model-configuration` 的发现 adapter 不反向导入本模块。

## 本地长流连接

对话发送、继续、回答交互、独立审阅和一次性生成在调用 [`apiFetch`](../../shared/services/localApiClient.ts) 时显式指定 `longStream: true`。即使调用方只等最终结果（如自动标题），底层仍要读完 SSE，因此也要指定。普通 JSON 请求和文件上传继续使用 `127.0.0.1`。

Chromium 限制同一主机和端口的并发 HTTP/1.1 连接数。为让普通请求及其跨域预检在多条流运行时仍能发出，客户端给每条长流分配独立的 `*.localhost` 主机名。调用方只传原 API 地址，端口、令牌和会话刷新由客户端统一处理。每条流仍独立读取、取消和收尾。并发行为见[跨入口集成测试](../orchestration/localApiStreams.integration.test.ts)。

本地客户端只接受相对路径和主机为 `127.0.0.1`、`localhost` 或 `*.localhost` 的地址。普通请求和上传都使用当前会话端口，外部地址在发出请求前被拒绝。`apiFetch` 禁止自动重定向，避免转发本机令牌。供应商地址只作为本地接口的业务参数提交。

## 一次性 AI 调用（`runOneShot` / `streamOneShot`）

自动补全、AI 写作、翻译、音频纪要和对话标题统一通过 `@app/model-inference` 的 `runOneShot`（等待完整结果）或 `streamOneShot`（边生成边接收 `onDelta`）请求 `POST /api/v1/ai/one-shot`。

- **强类型输入**：参数为用途键 `P extends OneShotPurpose`、对应输入 `OneShotInput<P>` 和可选 `options`（`signal`、流式回调 `onDelta`）。用途写错或缺少字段在编译期报错，运行时再以 `OneShotGenerationRequestSchema` 兜底校验，拦截 JS 调用方传入的空串或多余字段。
- **单点解析模型与思考强度**：业务调用方不读模型配置、不传 `modelId` 或 `reasoningEffort`。`resolveOneShotModelConfig` 只通过 [`model-configuration`](../../domains/model-configuration/README.md) 的公开入口 `readAuxiliaryPurposeExecutionBinding`（不深入内部文件）一次性取得最终绑定：
  - `defaultStrategy` 为 `primary_model` 时未显式选择则跟随主模型，`fixed_model` 时必须为该用途显式选择模型；
  - `reasoningStrategy` 为 `lowest_supported` 时取所选模型支持的最弱思考档，`follow_primary` 时沿用主模型当前思考档；
  - 无可用模型时不发请求，直接抛出 `OneShotGenerationError`（`kind: 'model_unavailable'`），携带本模块本地化 catalog 的中英文说明，由调用方按各自既有错误通道提示用户（编辑器写作与音频操作走全局通知，自动补全与对话标题保持静默）。
- **流读取与终态**：`readOneShotEventStream` 与 `/conversation/next` 共用 `orchestration/readServerSentEventFrames.ts`（Linnkit `createServerSentEventFrameParser` 分帧、统一中止与 reader 清理），每个事件按 [`OneShotGenerationEventSchema`](../../../../packages/schemas/src/one-shot-generation/wire.ts) 校验且要求事件名与 `payload.type` 一致。
  - 交付可见正文后，后端不再自动重试。成功时，全部 `delta` 拼接为按用途整理前的可见正文，最终返回整理后的 `result.text`。
  - HTTP 200 之后读取响应流中途断开在读取边界归类为 `ServerSentEventReadError`，一次性调用转为 `OneShotGenerationError`（`kind: 'transport'`, `code: 'one_shot.stream_interrupted'`）；用户取消、协议校验失败和调用方回调自身抛出的异常各自保持原样，不误归为传输失败；
  - 收到 `failure`、未收到终态事件即断开，或终态后又出现事件都抛出 `OneShotGenerationError`；
  - 用户取消时停止交付后续事件，即使已读到同一网络分块。读取 HTTP 错误响应体期间取消也抛出 `AbortError`。
- **失败说明**：给用户看的原因用 `describeOneShotFailure(error)` 取得，它按稳定的分类和错误码给出当前语言的原因与下一步（额度、限流、密钥、断网、模型不可用、内容过滤）。`error.message` 可能是技术文字，只用于日志。额度类失败码清单由本模块统一定义，对话错误归一化复用同一份判断，不各自维护。

## 独立 Agent 流（`streamAgentRun`）

不需要侧边栏对话线程、但仍依赖后端工具与 Agent loop 的入口（当前为文档审阅）使用收窄后的 `streamAgentRun` 请求 `POST /api/v1/conversation/next`。

`streamAgentRun` 只保留 Agent 运行所需的字段，不包含任何一次性用途字段；旧的 `generateText` 与 `unifiedApiService.js` 已删除。

它通过 `orchestration/readGenerationEventStream.ts` 复用 `readServerSentEventFrames.ts` 读取 `/conversation/next` 的 SSE，按 `validateSSEEvent` 校验事件，并由 `functions/resolveGenerationStreamFailure.ts` 依据终态判断成败：

- 收到 `error` / `transport_error`，或 `transport_end` 的原因不是 `complete`，都算失败；
- HTTP 请求失败或流读取中途断开归类为 `GenerationStreamError`（`code: 'transport_error'`）；流关闭时没有 `transport_end` 也算失败；
- 流与传输失败先回调 `onError` 再原样抛出 `GenerationStreamError`，且不回调 `onStreamEnd`；调用方回调自己抛出的异常原样透传，不误归为传输失败；用户取消统一抛 `AbortError`，不回调 `onError`；
- 给用户看的失败说明可通过 `describeGenerationStreamFailure(error)` 取得，与一次性调用共用同一套错误码映射与本地化文案。

对话主链路自行组装请求和读取投影（`domains/conversation/services/` 的 `assistantService.ts` 与 `conversationService.ts`），仅由前者从本模块消费 `determineModelId`。定时任务默认模型同步由 `orchestration/syncScheduledDefaultModel.ts` 负责。
