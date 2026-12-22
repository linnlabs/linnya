# 一次性文字生成

[AI 调用规范](../../../../../docs/development/ai-calls.md)区分一次性调用、Agent 与专用模型能力。这里负责无工具、无对话历史的一次问答。文档审阅需要工具和多轮，仍走 Flow。

## 入口与数据流

- App Server 按工作区装配 `createWorkspaceOneShotGeneration`。后端调用 `runOneShot` 等待终态，或调用 `streamOneShot` 接收中间事件。两者返回同一个 `result` 或 `failure` 判别联合，均接受取消信号。
- [HTTP 路由](../../../../electron-main/routes/oneShotGenerationRouter.ts)使用 Renderer 鉴权和 50 MB 请求体上限。`POST /api/v1/ai/one-shot` 的请求和事件以[线上合同](../../../../../packages/schemas/src/one-shot-generation/wire.ts)为准。每条 SSE 的事件名等于载荷类型，路由写一次返回的终态后关闭响应。断开响应直接中止在途推理或退避等待。
- 界面统一入口按[模型配置](../../../../../apps/renderer/domains/model-configuration/README.md)发送已选模型和请求的思考档位。Host 校验请求，取[用途定义](../../agent-registry/one_shot/index.ts)拼装系统说明与用户数据。一次性调用不经过 Agent 的 LlmNode，因此[请求准备](./functions/prepareGeneration.ts)用 Linnkit 的 `resolveEffectiveEffort` 按目标模型的 `reasoning` 能力确定有效档位。返回 `null` 时省略思考参数，返回 `off` 时才映射为文字推理端口的 `none`。路由与凭据准入仍由[推理适配器](../../adapters/inference/README.md)负责，不切换模型。
- [执行器](./orchestration/createOneShotGeneration.ts)只向界面发送可见正文。独立思考事件不进入正文，内嵌思考标签由[流过滤器](./functions/visibleAnswer.ts)跨分片识别。每次尝试重新建立过滤状态，未闭合的思考段在流结束时丢弃。
- 成功返回 `result` 时，拼接整条流的所有 `delta`，恰好得到按用途整理前的可见正文。流尾暂存的可见字符会在终态前补发，包括达到长度上限的情况。失败、取消和内容过滤不会补发。最终以用途整理过的 `result.text` 为准，达到长度上限时 `truncated` 为真。

## 重试与用量

同一请求共享推理 trace，每次模型调用有独立 attempt。只有尚未向调用方交付可见正文的可重试失败才会触发重试，最多两次，依次等待 250 和 500 毫秒。流式调用一旦交付正文，后续失败立即返回。进程内 `runOneShot` 只交付终态，中途断流仍可重试。取消不重试，连接仍在时以 `transport` 类别和 `request_aborted` 代码结束。

[Token Accounting](../../adapters/token-accounting/README.md)按每次实际请求累计 `one_shot_usage`。输入校验和模型准入拒绝不计入，失败和取消保留已上报的用量。失败归类、记账和日志与[受管文字端口](../../adapters/inference/README.md)共用一份实现。写账失败终止生成，不能重复请求模型。一次性调用不创建对话、运行、事件历史或恢复断点。

用量表按天累计，不保存单次记录。每次成功或取消的模型请求写一行信息日志，含用途、模型、重试次数、耗时和输入输出 token，用来查单次调用。失败日志记录用途、模型、错误类别、代码与耗时。输入未通过校验时不记录请求字段。未归类异常只在 `unexpected` 中额外记录安全的错误类型和可用的稳定错误码，不记录异常消息。

业务验证见[生成集成测试](./__integration-tests__/oneShotGeneration.integration.test.ts)和 [ApiServer 生命周期测试](../../../../electron-main/services/apiServer.lifecycle.test.ts)。
