# `@linnya/provider-catalog`

Linnya 产品专用的 Provider Catalog
package。它拥有经过审计的产品目录、模型准入、公开目录与 Host 私有 runtime
binding 的同代生成，以及 models.dev 上游同步和差异报告。

本 package 是 Provider Catalog 的唯一源码 owner。应用只通过 package
exports 消费目录；旧 `src/domains/provider-catalog`
和 Host 私有 manifest 入口不保留兼容转发层。

## Owner

- ProviderDefinition、ProviderConnectionDefinition、ProviderModelDefinition 与 Linnya
  stable/preview/hidden 产品政策；
- models.dev 输入严格解析、source digest、admission policy 与双投影生成；
- `@linnya/provider-catalog` 的公开只读查询；
- Host 按 connection 查询实时模型元数据时共用的单 Provider 解析与准入投影；
- `@linnya/provider-catalog/runtime-bindings`
  的 Host-only 严格解析与只读 registry；
- package-local sync/check/diff 和生成资产一致性。

## 明确不拥有

- API Key、OAuth token、ProviderAccount、ConfiguredProvider 或 Workspace
  ModelConfig；
- AI SDK factory、请求体、SSE、usage、continuation 或错误分类；
- Agent loop、上下文、工具执行、retry/fallback；
- ChatGPT `/models` 或 Ollama 本地运行时的动态模型发现；
- Renderer 状态和设置交互。

## 上游事实复用原则

模型目录变化应尽量表现为上游数据变化，而不是 Linnya 代码变化。Provider、模型 ID、容量和能力资料优先来自 models.dev、厂商官方动态目录或其他经过审计的开源数据源；Linnya 只维护产品准入、发布状态和无法安全自动推导的少量政策，不在多个模块复制静态模型表。

上游新增模型且现有 connection/route/package 已覆盖其协议时，正常改动范围应限于同步、人工 diff、准入 policy 与业务 conformance，不得新增 Provider
factory、Host 分支或 Renderer 特例。只有上游资料缺失、错误或不满足产品安全要求时，才允许维护最小的本地补充事实，并记录来源、理由、复核时间和删除条件。

目录数据来自 models.dev；语言推理 codec 由
`@linnlabs/linnkit-provider-ai-sdk` 统一接入 Vercel AI SDK Provider package。Catalog 只拥有外部事实到产品目录与
runtime binding 的投影，不拥有第三方协议实现。

models.dev 的视觉能力只说明模型是否理解图片，尚不声明图片可出现的消息角色。
现有 `model_route_bindings.input_policy` 只补充已经实测的 `tool_result_image: true`，
不维护第二份模型资料表。2026-10-20 审核 OpenCode Go `deepseek-v4.1-flash`：
两张新生成图片的文字、颜色识别与四次请求通过，使用上游 compatible SDK 原生 multipart tool opt-in。
政策仅适用于该 connection 的该模型，不能扩展到其他 Go 或 compatible 视觉模型；
新模型和容量、一般视觉资料继续同步 models.dev。每次相关 SDK/Provider 合同更新时复核，
上游能够声明图片角色后删除本地政策并改用上游事实。

具体 wire codec 继续遵循
[`@linnlabs/linnkit-provider-ai-sdk`](../linnkit-provider-ai-sdk/README.md)
的 package-first 规则：优先复用 Vercel AI SDK 或经过审核的开源 Provider
package，把高速变化的模型和协议维护交给其上游 owner；Catalog 不以生成资产为理由复制请求体、SSE、工具或 usage 实现。

## 依赖方向

本 package 只允许依赖
`@app/schemas/provider-catalog`、`@app/schemas/model-inference`、`zod`；sync 子入口可以依赖 Node 标准库。禁止依赖 Linnkit、AI
SDK、Electron、Renderer、Cloud、Model Catalog 和 Linnya Host 源码。

Renderer 只能通过 Linnya HTTP DTO 消费公开目录，禁止导入
`runtime-bindings`。Linnya Host 可以分别读取公开目录与 runtime
binding，但 Catalog package 不反向调用 Host。

## 修改地图

| 要改的内容                       | 唯一入口                                                                 |
| -------------------------------- | ------------------------------------------------------------------------ |
| Provider/模型公开合同            | `src/definitions/providerCatalog.ts`                                     |
| 跨端 HTTP wire schema            | `packages/schemas/src/provider-catalog/`                                 |
| models.dev 输入合同              | `src/features/catalog-admission/definitions/modelsDevSource.ts`          |
| 产品身份、模型准入与已验收 route | `src/features/catalog-admission/registry/providerAdmissionPolicies.ts`   |
| 外部事实到两个生成投影的规则     | `src/features/catalog-generation/generateProviderCatalog.ts`             |
| 单 Provider 资料解析与模型准入  | `src/features/catalog-admission/index.ts`                                |
| list/get/search                  | `src/features/catalog-query/`、`src/registry/providerCatalogRegistry.ts` |
| 同步、digest 和人工 diff         | `src/features/upstream-sync/`、`bin/provider-catalog-sync.ts`            |
| public catalog 资产              | `src/generated/provider-catalog.generated.json`                          |
| Host-only runtime binding 资产   | `src/generated/provider-runtime-bindings.generated.json`                 |
| 后端只读 API                     | `src/electron-main/routes/providerCatalogRouter.ts`                      |

## 六个不能混用的概念

- `ProviderDefinition`：OpenAI、Kimi（月之暗面）、智谱 AI 这样的供应商品牌；
- `ProviderConnectionDefinition`：品牌下具体的接入产品与 credential
  boundary，例如 OpenAI API、ChatGPT 订阅、Kimi Code 或 GLM Coding Plan；setup
  field、动态/静态模型来源和发布状态都属于 connection；
- `ProviderModelDefinition`：用于选型的模型资料，不是 Workspace 中已经配置的模型实例；
- `ModelConfig`：用户已经添加到当前 Workspace、可以被业务选择的模型；
- `InferenceEndpoint`：URL、凭据引用和严格 route 的运行连接，普通用户无需理解；
- `RuntimeAdapterProfile`：Host 内部把 canonical
  inference 交给哪个第三方 package codec。

“套餐”是产品计费方式，不是认证类型。订阅后仍发放普通 API
Key 的产品继续使用 ProviderDefinition、ConfiguredProvider 和 InferenceEndpoint；只有 OAuth、device
flow、短期令牌刷新或外部账号身份才需要 ProviderAccount。

“自定义 API”不是 ProviderDefinition。用户明确选择 OpenAI 兼容、OpenAI
Responses 或 Anthropic 兼容，再输入 URL、Key 和模型 ID；它不向持久化数据增加伪造的
`provider` 字段。

## 在线模型发现声明

`ProviderAdmissionPolicy.online_model_discovery` 在已有 connection 声明中指定少量共享列表协议，不维护第二份供应商映射。Host 通过 Host-only 子入口的 `getProviderModelDiscoveryPolicy` 查询，具体 HTTP、分页、取消与失败处理由 App adapter 拥有。没有声明的 connection 明确不支持在线查询；不能根据推理 route 或 models.dev 的 npm/api 观察值自动猜测列表协议。

同一列表协议的新供应商只需在原有 admission policy 声明能力，无需新增 Host adapter 或 Vue 分支。模型容量与能力继续复用既有 models.dev 投影；多协议产品的新 ID 必须先完成目录协议审核。这项联网能力声明随 package 代码发布，不改变 bundled 目录成员、生成资产或 runtime route。

Vercel AI SDK 的 Provider 合同统一推理调用，没有通用的供应商模型列表接口；其 Gateway 的 `getAvailableModels` 查询 Gateway 自身目录，不能作为用户直连连接的成员事实。参见 [AI SDK Provider 管理](https://ai-sdk.dev/docs/ai-sdk-core/provider-management)与 [Gateway 动态发现](https://ai-sdk.dev/providers/ai-sdk-providers/ai-gateway#dynamic-model-discovery)。

## 双投影边界

一次同步产生相同 generation ID/source digest 的两个投影：

1. public catalog：供应商品牌、有序 connection、setup
   field、帮助入口、模型容量和图片/tool/reasoning 能力，供后端只读 API 和 Renderer 使用；
2. runtime binding：按 connection ID 绑定官方 base URL、auth
   profile 和已通过 conformance 的 route profile，只供 Linnya Host 使用。

models.dev 的 `npm`、`api`
和其他目录 package 版本只是同步时的来源观察值，不能覆盖 Linnya runtime
policy。例如，正式 Provider 有专用 AI SDK package 时不得退回通用 compatible
codec；OpenCode
Go 可按模型混用 Chat、Responses 和 Anthropic，私有 binding 必须显式记录模型 route。ChatGPT 公开目录只声明产品身份与 OAuth
setup，授权后的模型来自当前账号的 Codex `/models`。

OpenCode Go 的模型级 `provider` 覆盖只作为待审查信号：缺少显式 model
route 时同步失败，不能根据上游 `npm`、`api` 或 `shape`
自动选择协议或静默套用默认 Chat。映射依据
[Go 官方 Endpoints](https://opencode.ai/docs/go/#endpoints)
审查；Go 与 Zen 即使模型 ID 相同也可能使用不同协议。上游弃用的模型先由模型准入排除；如果仍有 policy
binding 指向它，同步继续报错，维护者必须核对弃用事实、显式移除 binding 并提升 policy
version。

2026-11-29 起 models.dev 给 Go 的每个模型都标注协议路径。`model_admission.default_route_override_api_urls`
登记人工核对过、等同默认 route 的路径（目前只有 OpenAI 兼容前缀 `/inference/go/openai/v1`）：只写了这个路径、
没有 `npm`/`shape` 的覆盖按默认 Chat 接纳，与过去未标注时相同；带 `npm` 的覆盖仍要逐个写显式 binding。
这条规则只放宽“路径相同的重复标注”，不放宽协议判断。运行时 base URL 暂不迁到新前缀（无凭据探测新旧路径返回相同），
迁移要带 Key 实测后单独变更。

公开资产禁止出现 package、capability ID、API surface 和 auth
profile。Renderer 不能从模型名、URL 或上游 package 建议推断协议。

## 生图模型

声明了 `image_generation` 的 connection 会多出 `image_models` 列表，与对话模型分列：同一模型只属于一种用途，
进了 `image_models` 就不再出现在 `models`。名单来自 models.dev 的输出模态（输出含 `image`）且未弃用；
`model_id_prefix` 只记录官方 package 的协议限制（`@ai-sdk/google` 的生图入口只接受 `gemini-` 模型，
同样输出图片的 Deep Research 因此留在对话模型里）。没有声明的 connection（如聚合平台）规则不变。

生图模型与对话模型共用 connection 的 Key、base URL 和认证方式；runtime binding 只多一个
`image_generation_route_profile_id`，指向已通过受控 HTTP conformance 的官方 package route。公开目录只记身份与发布状态，
尺寸/宽高比和参考图能力属于 Host route 与官方 SDK 声明，不进目录。

当前接入 OpenAI API、Google Gemini、xAI 三个 connection。2026-11-29 同步时 models.dev 把 `openai` 下的
gpt-image 全部标为 deprecated、2.5 系列尚未收录，所以 OpenAI 的生图名单为空；上游补齐后同步即出现，不在本地维护模型表。

## Runtime binding 消费边界

- Provider onboarding 从 `@linnya/provider-catalog/runtime-bindings`
  投影默认 route，不再次解析 JSON；
- Linnya Host composition 用全部 binding 核对 adapter
  factory 的 surface/auth 完整性；
- BYOK
  live/readiness 从同一 registry 生成 target、URL 与环境变量约定，不维护第二张厂商表；
- runtime binding 不选择第三方 package。package factory 由 AI SDK
  adapter 的类型安全 registry 显式审核。

## 同步流程

显式执行 `pnpm run sync:provider-catalog`。同步器下载 models.dev
API 到内存、严格解析被消费字段、计算 SHA-256、按 admission
policy 生成两个资产，并输出模型新增、删除、容量变化及 runtime/source
observation 变化；原始 payload 不写入仓库。两个正式资产写入临时文件并通过单体 schema、generation/source
digest 和模型 route 跨投影校验后才替换，且不创建历史备份目录。source
digest 与 policy version 都未变化时不会重写资产。

同步只解析 admission policy 选中的供应商，未接入供应商的 schema 变化不阻断目录维护；
已选供应商仍完整校验，缺失资料和未知状态直接失败。上游 `alpha`、`beta` 均投影为
`preview`，`deprecated` 不进入语言模型目录。

OpenCode Go 的原生 Google 模型 `gemini-4-argon-contributor` 当前显式排除：连接合同只有
bearer auth，尚未接纳该模型需要的 Google API key profile 和长输出行为。排除同时作用于
发布目录与实时资料投影；完成模型级认证合同及对应 conformance 后移除。其他未知模型的
协议覆盖仍需审查，不能借排除机制静默跳过。

Google 原生 `gemini-4-argon` 同样暂不进入目录，直到 adapter 完成自动长输出续传的
请求边界验收；通过已有聚合商协议接入的同名模型不因此改变 route。

同步器是仓库维护能力，只通过根命令或 package-local `sync` / `sync:check`
脚本运行，不声明安装期 CLI bin。Catalog 当前是 `private` workspace package，提前把尚未构建的
`dist/catalog-sync.js` 声明成 bin 会让 clean install 产生无效链接警告，也会制造一个没有独立发布合同的入口。

`pnpm --filter @linnya/provider-catalog sync:check`
执行相同获取、生成和校验，但永远不写文件；上游有待评审变化时输出 diff 并以失败状态退出。应用启动和 Provider 页面打开都不会隐式执行同步。

Provider 删除、API 地址、package 建议和容量变化都必须人工评审。一个上游 Provider 可能同时包含 chat、embedding、TTS 等模型；Agent 目录必须依靠明确能力 admission，不能按名称猜测或整组接纳。新增 policy 前还要证明对应 factory、许可/NOTICE、single-step/zero-retry、tool/图片/usage/Abort/error 和 durable
continuation conformance。

Host 在用户刷新模型时可以调用公开的 `projectLiveProviderModelMetadata(connectionId, source)`
补充实时模型的容量与能力。`source` 是 models.dev API 原始解析结果；函数只根据现有 policy 的
`source_provider_id` 解析选中的 Provider，无关供应商的非法资料不会阻断本次查询。未知 connection、
没有 models.dev 来源、目标 Provider 缺失或非法都会明确报错，不回退到旧 bundled 资料。

该投影返回可用的语言模型资料：弃用、非文本输出、零容量模型会被排除。

发布目录和这个投影都按 models.dev 的 `type`（上游用途分类）取对话模型：未标注、`chat`、`image` 进目录；
`realtime`（只走 Live API）、`embedding`、`transcription`、`speech` 等，以及上游以后新增的类型都不进。
`image` 保留，是因为聚合平台通过对话接口出图的模型照样能文字回复。输出含 `audio` 本身不算排除理由，
全模态模型能正常文字对话。上游没标 type、又确实不是对话模型的（例如 Google 的 Lyria 音乐生成），
在对应 policy 的 `excluded_model_ids` 里逐个排除并写明解除条件。
实时资料查询不按 models.dev 的 `tool_call` 标记过滤；官方发现已经确认的工具能力不能被第三方目录的缺失或否定标记覆盖。
Host 只按精确 ID 补充缺失的容量等资料，官方响应决定实际能力。发布目录仍执行原来的 `requires_tool_call` 准入，二者共用资料校验与 route 审查。
实际可用模型 ID 必须由供应商的实时 API 决定；Host 只能按精确 ID 合并资料，不能把 models.dev 列表当作供应商当前可用模型。
函数不联网、不刷新目录 registry，也不生成或修改 bundled 资产、generation 或 runtime binding；这些仍由发布同步与人工审查拥有。
未审核的模型级 provider override 仍然报错，历史 route binding 在本次资料源中缺失则不阻断元数据查询；
完整发布同步继续校验双投影与失效绑定。Renderer 只接收 Host 投影后的 HTTP DTO。

ChatGPT `/models` 与 Ollama 本地发现是运行时动态来源，不进入
bundled models，也不由同步器联网刷新。Ollama Cloud 是同一 Ollama 品牌下的独立 API
Key connection；其 bundled 模型资料来自 models.dev，随正式 Catalog 审查发布。
用户刷新时，由 Host 查询 Ollama 官方 `/api/tags`、`/api/show` 决定当前候选与实时能力，
必要时使用上述窄元数据投影按精确 ID 补充缺失的输出上限。本 package 不拥有这些官方联网请求，
不把 bundled 清单或 models.dev 元数据当作实时可用模型列表；Cloud 仍使用自己的连接与凭据边界。

Catalog 运行时只暴露非 `hidden`
connection；同一品牌全部 connection 都隐藏时，品牌也不会进入公开 API。`hidden`
仍保留在生成资产与 Host runtime
manifest 中，供 conformance 和准入审阅使用，不能由 locale、环境变量或错误回退绕过。当前 GLM
Coding Plan 因官方仅允许指定工具使用而保持 hidden；Kimi
Code 与中国站普通 API 独立于既有国际站 connection，不能共用 Key 或静默切换 endpoint。

## 构建门禁

Linnya Electron Backend 保留 package export 边界，在运行时从本 package 的 `dist` 加载公开
Catalog 与 Host-only runtime binding。根目录的 `build:backend`、`dev:backend` 和
`watch:backend` 会先执行 `prepare:backend-workspace-dependencies`，构建 schema 后再构建本
package；不得让 Backend 直接读取未验证的历史 `dist`，也不得在运行时回退到 `src`。

本机干净全量 CI 中，公共包门禁和 Backend 复用本轮第一次成功编译的 Catalog。单独运行 Backend 或 `pack-smoke` 会重新编译；`pack-smoke` 在两种运行方式下都会实际打包并解包验收。

`pack-smoke` 不只检查 tarball 存在：它会解包制品，分别通过 Node ESM/CJS 导入两个公开入口，
验证 public catalog 与 runtime binding 属于同一 generation，并执行代表性的 connection/binding
查询。根 `test:provider-package-gate` 同时覆盖本 Catalog package 与 AI SDK adapter package。

- `pnpm --filter @linnya/provider-catalog typecheck`
- `pnpm --filter @linnya/provider-catalog build`
- `pnpm --filter @linnya/provider-catalog test`
- `pnpm --filter @linnya/provider-catalog sync:check`
- `pnpm --filter @linnya/provider-catalog pack-smoke`
- `pnpm run guard:provider-package-boundary`
- `pnpm run test:provider-catalog-package-gate`

业务测试覆盖 source
key/id、关键容量、模型能力 admission、deprecated/non-text-output 过滤、上下文/输入上限、动态目录、专用 route 不被上游 npm 建议覆盖、公开/私有投影隔离、generation/digest 一致、同步 no-op 不写盘、非法上游输入不产生半套资产、人工 diff 摘要以及 list/get/search。不要为字段顺序、README 文案或整个 JSON 快照写测试。

本 README 是 Catalog 所有权、双投影、同步事务和业务门禁的长期真源。AI SDK
factory 与 codec 的长期合同由 `packages/linnkit-provider-ai-sdk/README.md`
持有；Catalog 不反向依赖该 package，二者只由 Linnya Host composition 显式连接。
