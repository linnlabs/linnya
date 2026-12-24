# AI 调用规范

Linnya 里任何会请求 AI 模型的代码都按本文接入。本文说明分哪几类、各从哪里调用、登记在哪里、模型怎么选、用量记到哪里，以及门禁检查什么。实现细节在文末列出的 owner 文档。

## 1. 先判断属于哪一类

| 类型 | 判断标准 | 例子 | 登记在哪里 | 怎么调用 |
| --- | --- | --- | --- | --- |
| **Agent 运行** | 要用工具、要跑多轮、要读对话历史，或要能暂停与继续 | 对话、文档审阅、批注、表格填充、子 Agent | [`agent-registry/agents`](../../src/app-hosts/linnya/agent-registry/README.md)，插件写在自己的 `agents/` | 对话入口 `/conversation/next`，或子 Agent 调用 |
| **一次性调用** | 一问一答：给一段数据，拿回一段文字，不用工具，不读历史 | 自动补全、AI 写作、翻译、音频纪要、对话标题 | [`agent-registry/one_shot`](../../src/app-hosts/linnya/agent-registry/README.md)，用途清单在 [`one-shot-generation`](../../packages/schemas/src/one-shot-generation/purposes.ts) | 第 2 节的 `runOneShot` |
| **后台任务的文字请求** | 成批处理数据，并自带批次、单次超时、降并发和重试 | PDF 页面识别、图片描述、知识图谱抽取、插件内容生成 | 用途名写在提示词定义旁边 | 第 2 节的受管文字端口 |
| **专用模型能力** | 输入或输出不是文字问答 | 图片生成、向量、重排、文档识别、语音转写 | 用途名写在发起请求的模块里 | 宿主注入的受管端口，见下文，不直接请求供应商 |

这几类文字调用使用不同的函数，不做成一个带模式开关的函数：Agent 需要对话、工具、历史和续跑参数，返回一串运行事件；一次性调用只需要用途和数据，返回一段文字；后台任务自己写提示词、自己决定何时重试。合成一个函数会让一半参数在另一半场景里无效，编译器也拦不住误用。它们共用模型路由、凭据、供应商实现和计价。

拿不准时先按一次性调用做。以后确实需要工具，再改成 Agent；确实要自己管批次和重试，再改用受管端口。

专用模型能力的请求同样必须带 `purpose`，格式和第 2 节的文字请求相同。按“为了什么”起名，同一个模型用在不同环节时分开写，例如导入文档的向量是 `knowledge.import_embedding`，查询的向量是 `knowledge.query_embedding`。插件的用途带插件前缀，Host 自己的不带，例如 `conversation_image_generation`。端口由装配处用下表的函数创建并注入，用量写入传入的工作区数据库。

| 能力 | 受管端口 |
| --- | --- |
| 向量、重排 | [`createMeteredEmbeddingPort`](../../src/app-hosts/linnya/adapters/inference/orchestration/createEmbeddingPort.ts)、[`createMeteredRerankingPort`](../../src/app-hosts/linnya/adapters/inference/orchestration/createRerankingPort.ts) |
| 图片生成 | [`createMeteredImageGenerationPort`](../../src/app-hosts/linnya/adapters/image-generation/orchestration/createImageGenerationPort.ts) |
| 文档识别 | [`createMeteredDocumentOcrPort`](../../src/app-hosts/linnya/adapters/document-ocr/orchestration/createDocumentOcrPort.ts) |
| 语音转写 | [`createMeteredTranscriptionPort`](../../src/app-hosts/linnya/adapters/transcription/orchestration/createMeteredTranscriptionPort.ts) |

接入新的供应商或接口时，先查 AI SDK 有没有官方 package，有就用它。请求格式、各模型的参数差异和响应解析由上游维护，仓库里只写选哪个 package 和怎样投影结果。没有官方 package 才自己写协议实现，目前只有文档识别的 Paddle 接口属于这种情况。

插件不创建端口，从 `@plugin/backend/inferenceRuntime` 取得，图片由[界面发起的生成](../../packages/plugin-host-contract/README.md#界面发起的生成)代为请求。

## 2. 发起文字请求

### 一问一答用 `runOneShot`

调用方只给**用途**和**数据**，不写提示词，不选模型，不处理重试。

- 界面：从 `@app/model-inference` 调用 `runOneShot`（等完整结果）或 `streamOneShot`（边生成边显示）。
- 后端：调用 [`application/one-shot-generation`](../../src/app-hosts/linnya/application/one-shot-generation/README.md) 的同名能力。

执行器仅在尚未交付可见正文时对可重试失败最多重试两次。交付正文后若生成中断，直接返回失败。进程内 `runOneShot` 只交付完整结果，中途断流仍可重试。取消会中止请求或退避等待。

成功时，整条流的 `delta` 拼接为按用途整理前的完整可见正文，末尾暂存的可见字符在 `result` 前发出。整理后的文字以 `result.text` 为准。

### 自带批次和重试的后台任务用受管端口

一次性执行器自带的重试会和任务自己的重试叠在一起，因此这类任务直接调用 Host 交给它的文字端口 `TextGenerationPort.generate`，每次调用只发一次请求。提示词、模型参数、超时和重试都由任务自己负责，Host 负责记用量和日志。

- 插件和插件 Worker 从 `@plugin/backend/inferenceRuntime` 或 `@plugin/backend/worker/inferenceRuntime` 取端口。Host 代码由装配方注入，端口来自 [`createMeteredTextGenerationPort`](../../src/app-hosts/linnya/adapters/inference/features/text-generation-metering/orchestration/createMeteredTextGenerationPort.ts)。
- 请求必须带 `purpose`，写明谁为了什么调用。它由小写字母、数字、下划线和点组成，1 到 80 字，只用来记用量和查日志，不影响模型、路由和权限。
- Host 自己的用途用 `PromptKeys` 里的键，例如 `pdf_ocr`。插件的用途带插件前缀，例如 `knowledge.graph_extraction`。插件内容生成由 Host 统一记为 `plugin_generation`。
- 用途名定义在提示词旁边，调用点只引用。

## 3. 新增一种一次性用途

1. 在 [`packages/schemas/src/one-shot-generation/`](../../packages/schemas/src/one-shot-generation/purposes.ts) 的 `purposes.ts` 增加用途键和结构化输入，在 `wire.ts` 登记对应请求。输入只含数据。
2. 在 `agent-registry/one_shot/<用途>/` 写定义：固定说明、怎样把输入拼成用户消息、怎样整理结果。
3. 在 [`model-configuration`](../../apps/renderer/domains/model-configuration/README.md) 的 `AUXILIARY_MODEL_PURPOSE_REGISTRY`（`apps/renderer/domains/model-configuration/features/purpose-model-bindings/definitions/modelPurposes.ts`）登记默认模型策略与思考强度策略，补用途名称，并放进设置“AI 功能”页对应的分组。
4. 测试覆盖真实业务：正常结果、失败、取消，以及这个用途特有的整理规则。

缺少任何一处登记，类型检查不会通过。

提示词遵守两条：固定说明只写在定义里，不散在调用方；用户写的内容和文档内容放进带标签的数据区，不混进固定说明。

## 4. 模型配置

一次性用途默认都沿用主模型。设置“AI 功能”页的“使用推荐的配置”默认打开，全部用途使用主模型；关闭后才按用途单独选过的模型执行。

每种用途的默认模型策略（未单独选模型时沿用主模型还是必须先选定）、思考强度策略（沿用主模型当前档位还是取所选模型支持的最弱档），以及用户的显式选择，均归 [`model-configuration`](../../apps/renderer/domains/model-configuration/README.md) 拥有（策略登记在 `AUXILIARY_MODEL_PURPOSE_REGISTRY`，选择持久化在 Pinia id `models` 下），不放入 `@app/schemas`。

界面请求只在 Renderer 统一入口（`@app/model-inference`）通过 `model-configuration` 的公开入口解析一次，向 Host 发送已选模型和请求的思考档位。后端调用由装配方提供已解析的模型。业务代码不读模型设置，不写模型名，不写“没有就换另一个”的判断。没有可用模型时明确报错，由界面引导用户去设置的“对话模型”页添加。

沿用主模型的档位可能超出目标模型的能力。一次性调用只在[后端请求准备阶段](../../src/app-hosts/linnya/application/one-shot-generation/functions/prepareGeneration.ts)通过 Linnkit 的 `resolveEffectiveEffort` 按目标模型裁剪，不改写用户选择。返回 `null` 时不发送思考参数，返回 `off` 时才映射为端口的 `none`。

## 5. 用量与诊断

- Agent 的用量按运行记账。对话运行使用 `agent_run_costs`，文档审阅等[无对话的独立运行](../../src/app-hosts/linnya/adapters/flow/README.md#21-无对话的独立运行)使用 `standalone_agent_run_costs`。
- 一次性调用和各受管端口的用量由 Host 自动记录，写入 `one_shot_usage`，按本地日期、用途和模型累计次数、成败、取消、token 和已知美元费用。每次模型请求都计入，包括重试，失败和取消保留已经报告的用量。模型准入拒绝、缺凭据、向量空间不符，以及开始前已经取消的请求没有发出，不计入。内容拦截记为失败。请求信号中止一律记为取消，包括任务自己的单次超时，Host 收到的信号不区分两者。
- 专用模型能力每调用一次端口记一次：向量分批、文档识别轮询、一次要多张图都不重复计。长音频的每段各调用一次端口，各记一次。
- 向量和重排按供应商报告的输入 token 计价。图片、文档识别和转写只记次数，并计入未计价次数，不估算金额。
- 插件的 Worker 请求，以及插件在 Backend 里直接发起的向量、重排和文档识别请求，缺少用途时照常执行，记为 `unspecified`。这只来自合同增加用途之前打包的插件，新代码由类型检查要求必填。
- 写账失败时本次请求以不可重试的错误结束，不再请求模型。
- 缺价或没有实际用量的请求另计未计价次数，不保存提示词和回复内容。累计表查不到单次调用，单次的用途、模型、耗时和 token 看日志。
- 一次性调用不产生运行事件。Agent 的事件用来显示对话、展示工具步骤和中断后继续，一问一答没有这些步骤，结果直接写回文档或标题。
- 每次请求成功或取消写一条日志，失败写一条结构化日志，含用途、模型、错误类别、错误码和耗时。遇到未归类异常时，只在 `unexpected` 中额外记录安全的错误类型和可用的稳定错误码，不记录异常消息。拒绝未通过校验的输入时不记录原始字段。日志和用量均不含提示词、回复、文件路径或密钥。

## 6. 门禁

[`guard:model-inference-boundary`](../../scripts/guards/model-inference-boundary-guard.ts) 检查供应商 SDK、模型配置、推理合同与 AI 调用入口边界。以下 AI 调用与 SDK 导入检查使用 TypeScript AST，注释和普通说明字符串不算命中；其余旧边界规则保持原口径。当前可执行检查如下：

- **INFERENCE-04 Provider SDK 导入**：扫描 `src`、`apps`、`cloud`、`packages`（含 `packages/plugins`）的生产源码，`ai` 与 `@ai-sdk/*` 只能由 Host 的 ai-sdk capability 目录（`src/app-hosts/linnya/adapters/` 下 `inference/`、`image-generation/` 和 `transcription/` 各自的 `capabilities/ai-sdk/`）和正式 adapter package `packages/linnkit-provider-ai-sdk/` 导入。
- **INFERENCE-28 原始模型端口**：扫描 `src`、`apps`、`cloud`、`packages` 的生产源码。下列端口自己不记用量，只允许在对应位置创建。判断依据是导入符号，不按变量名猜。业务代码拿到的受管端口可以直接调用，用途由类型检查保证。
  - `createTextGenerationPort` 和 `createDefaultHostInferencePort`：统一执行器 `src/app-hosts/linnya/application/one-shot-generation/`、推理适配器 `src/app-hosts/linnya/adapters/inference/`，以及 Agent 运行时装配 `src/app-hosts/linnya/adapters/runtime-assembly/graphRuntimeFactory.ts`。
  - `createEmbeddingPort` 和 `createRerankingPort`：推理适配器，以及知识库的开发诊断目录 `packages/plugins/knowledge/dev/diagnostics/`。诊断命令只读被诊断的 Workspace，不能往它的用量表里写，也不进产品构建。
  - `createImageGenerationPort`、`createDocumentOcrPort` 和 `transcribeWithAiSdk`：分别在 `src/app-hosts/linnya/adapters/` 下的 `image-generation/`、`document-ocr/` 和 `transcription/`。
- **INFERENCE-29 界面生成接口**：扫描 `apps/renderer/` 的生产源码，`fetch` / `apiFetch` 等请求 `'/api/v1/ai/one-shot'` 或 `ONE_SHOT_GENERATION_PATH` 只允许出现在 `apps/renderer/app/model-inference/`；请求 `'/conversation/next'` 只允许出现在对话服务 `apps/renderer/domains/conversation/services/conversationService.ts` 与不带对话的独立 Agent 运行入口 `apps/renderer/app/model-inference/orchestration/streamAgentConversation.ts`。只检查实际请求调用，注释和普通字符串里的说明不算。
- **INFERENCE-30 直接请求供应商**：扫描 `src`、`apps`、`cloud`、`packages` 的生产源码，不得直接 `fetch` 供应商模型接口路径（`chat/completions`、`/messages`、`/responses`、`images/generations`、`images/edits`、`embeddings`、`rerank`、`audio/transcriptions`、`audio/translations`、`tokenizer`、`:countTokens`、`/api/tags`、`/api/show` 等）。只允许以下出口实现目录：`packages/linnkit-provider-ai-sdk/`、`src/app-hosts/linnya/adapters/inference/`、`src/app-hosts/linnya/adapters/image-generation/`、`src/app-hosts/linnya/adapters/document-ocr/`、`src/app-hosts/linnya/adapters/token-accounting/`、`src/app-hosts/linnya/adapters/provider-model-discovery/`、`src/domains/model-catalog/features/model-discovery/`。

迁移期已有的越界调用登记在单独的定义文件 [`aiCallLegacyAllowlist.ts`](../../scripts/guards/model-inference-boundary/definitions/aiCallLegacyAllowlist.ts)，每条记录文件路径、规则号、当前命中次数 `count`、保留原因和后续去向。存量名单只减不增：

- 名单外的文件或规则新增命中会失败；同一文件命中次数超过 `count` 也会失败。
- 名单里的文件被删除、不再命中该规则，或命中减少但 `count` 没有收紧时同样失败，并提示删除该条或收紧 `count`。
- 减少存量时，把调用改到对应统一入口或 owner 后，删除该条或把 `count` 改为实际命中数，再运行 `pnpm -s guard:model-inference-boundary`。没有自动放宽基线的更新命令。

新增文字请求按第 2 节选入口，不扩大旧调用的使用范围。业务向测试见 [`scripts/__tests__/model-inference-boundary-guard.test.ts`](../../scripts/__tests__/model-inference-boundary-guard.test.ts)。

## 7. 文档地图

| 想知道 | 去哪里看 |
| --- | --- |
| 有哪些 Agent 和一次性用途，怎么登记 | [Agent Registry](../../src/app-hosts/linnya/agent-registry/README.md) |
| 推理端口的边界 | [Model Inference](../../src/domains/model-inference/README.md) |
| 请求怎样落到供应商，受管文字端口与错误分类 | [Inference Adapter](../../src/app-hosts/linnya/adapters/inference/README.md) |
| 各种请求怎样结算用量和写日志 | [Token Accounting](../../src/app-hosts/linnya/adapters/token-accounting/README.md) |
| 有哪些模型、能力与凭据 | [Model Catalog](../../src/domains/model-catalog/README.md) |
| 用户怎样为用途选模型 | [Model Configuration](../../apps/renderer/domains/model-configuration/README.md) |
| 界面侧入口 | [Renderer 模型请求装配](../../apps/renderer/app/model-inference/README.md) |
| 插件怎样使用模型 | [插件 AI 交互](../plugins/guides/12-ai-interaction.md#先选择入口) |
