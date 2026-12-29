# @app/schemas

> **全链路权威规范**：[`docs/conversation-platform/`](../../docs/conversation-platform/README.md)。不变量以 [`00-invariants.md`](../../docs/conversation-platform/00-invariants.md) 的 `INV-nn` 为准；本文是实现级说明，冲突时以规范为准。

## 1. 模块定位

`@app/schemas` 保存 Linnya 前后端共同依赖的**产品边界与 API 合同**。它提供稳定类型、Zod schema、解析函数和少量与合同一致性直接相关的纯函数。

本包的目标是让跨进程、跨端和跨插件的数据边界具备同一个事实来源，而不是承载业务流程或运行时内核。

`JsonValueSchema` 的 `lazy` 只负责递归引用，所有 JSON 节点共用同一个 union schema。
不能在 lazy getter 中重新构造分支；文档 RPC 会多次验证嵌套数据，逐节点构造 schema 会造成主线程长任务。

当前主要覆盖：

- Conversation API DTO。
- 用户消息的引用 `user_quote` 和点名 `mentioned_agents`（1–3 个 `{ agent_id, name }`，`agent_id` 是 `custom:<编号>`，`name` 是发送时的名字）；请求和落库的用户消息用同一份 schema。
- 当前 root 输入的有界引语 DTO（事件身份、原输入文本 hash 与原句）；核对流程归 App Host，不代表事实或授权认证。
- Conversation CLI 与 App bridge 的版本化 command、response、handshake 和连接描述合同。
- Conversation UI message、tool message 与稳定身份合同。
- 内置 Agent prompt key 与配置合同。
- DocumentView 文本视图合同。
- Citation 引用合同。
- 插件 manifest 与插件商店共享合同。
- 语义字段的日历日、带时区时刻、精确十进制和勾选文字[解析规则](./src/semantic-value-parsing.ts)。字段写入、查询和改型预览可共用相同的解释。
- Workspace mutation 事件合同。
- 文档、文件夹[名称规则](./src/workspace-node-name.ts)：界面与后端写入共用，规则说明见[节点名称](../../src/features/workspace/README.md#节点名称)。
- [Markdown 修订](./src/markdown-revisions.ts)包含 Pending DTO、完整快照和带版本校验的 Editor 原子提交合同。提议 ID 与内容 revision 分别表达身份和更新。整篇接受或拒绝也可显式引用已读正文版本，不能同时附带整篇基线或局部范围。可用 `baselineEdits` 一次携带严格有序的原位输入，只有提交对应块时才允许整篇接受声明已合并。两种提交都要求完整的待审身份与版本清单。编辑器原位保存把旧块和新块按位置递增组成一次提交，成功回执中的规范块与请求顺序一致。同一入口公开应用级改动修订设置及读写通道，默认 `review`，可选 `auto_accept`。工具参数不接受模式覆盖。
- [评论](./src/document-comments.ts)的讨论、作者、操作与失败码，以及评论对应[哪几个字](./src/document-comment-quote.ts)的记录与找回规则；列表可只取内容已删除的讨论，默认仍为全部。存储与权限归 [comments](../../src/domains/comments/README.md)。
- [把评论交给 Agent](./src/document-comment-agent-runs.ts)的请求、每条讨论的处理状态与失败码；发起与写回归 [comment-agent-runs](../../src/app-hosts/linnya/application/comment-agent-runs/README.md)。
- 文档历史的最小版本身份、时间快照及恢复请求合同；保留规则归 [document-history](../../src/domains/document-history/README.md)，不放进 schema 包。
- Shell command owner 与 process control 的跨进程合同。
- Conversation 的轻量 subrun 索引合同。
- 系统 subrun-batch 输入与结果合同。
- Todo、TaskState、Subagent、Workspace document read 与 tool-output read 工具结果合同。
- 用户可见错误消息与操作结果合同。
- Model inference 的 language/embedding/reranking、document OCR 与音频转写跨端 route 合同；完整模块边界见 [Model Inference README](../../src/domains/model-inference/README.md)。
- [一次性 AI 调用](./src/one-shot-generation/purposes.ts)的用途清单、各用途结构化输入，以及请求与流事件的线上合同；模型默认策略与思考档位策略仅用于界面，归 [model-configuration](../../apps/renderer/domains/model-configuration/README.md) 拥有，提示词和执行归 App Host。
- Provider Catalog 的公开生成资产和 HTTP list/get read model；Host 私有 runtime binding 不属于共享合同。
- Provider Account 授权状态、授权结果和脱敏错误的 HTTP 合同；OAuth token 与刷新凭据不属于共享合同。
- 配色建议与配色检查的入参、DTO 和错误码（`./color-palette`）；算法归 `@linnya/color-core/palette`，流程归 [color-palette domain](../../src/domains/color-palette/README.md)。
- Custom API 注册的 strict wire request、Host admission command 与模型发现 DTO；request 和 admission 后的类型不得混用。
- [历史时间](./src/history-time.ts)（某件事发生在什么时候）的唯一写法：界面短写法 `formatHistoryTime`（刚刚 / 12 分钟前 / 14:32 / 昨天 14:32 / 11月9日 / 2025年11月9日）、完整写法 `formatHistoryDateTime`，以及给 Agent 与命令行的 `formatAgentTimestamp`（本地时间带时区偏移，不用 UTC 的 `Z`）。Renderer 经 `@app/localization` 的 `useHistoryTime` 取用；不得在业务模块里另写同类格式化。截止日期、时长与日志时间不归这里；存储与跨进程 wire 继续用毫秒或 UTC ISO。

Language route 的图片来源与模型视觉能力分别接纳。Profile 的 `tool_result_image`
为 `false`、`true` 或 `opt_in`：`opt_in` 只允许已验收的配置生产者显式补充模型政策，
通用投影默认仍为关闭；最终持久化 `input_support` 只保存布尔事实，重新解析不会删除已准入能力。
模型视觉能力关闭时，任何政策都不能开启用户或工具图片。

## 2. 边界

### 2.1 本包拥有

- 前后端都必须理解且需要独立校验的产品 DTO。
- IPC、HTTP、持久化投影或插件 manifest 等边界上的稳定数据形状。
- 与 schema 本身不可分割的一致性校验和严格 parser。
- 内置 prompt key 等跨端稳定常量。

### 2.2 本包不拥有

- Agent/runtime 事实事件、执行状态、SSE 事件与事件工厂。这些属于 `linnkit/contracts`。
- Graph、ToolNode、child run、上下文管理或模型调用。
- 具体工具实现、并发编排、结果聚合策略和取消流程。
- Renderer 组件、展示状态、虚拟化或滚动行为。
- 某个 domain 的内部实体、store 或 orchestration。
- Slides 等插件自己的业务合同；插件私有合同应留在对应插件包。

严禁为了方便把业务内部类型放进本包。只有当两个独立边界确实需要交换同一份稳定数据时，才应提升为共享 schema。

`src/commands/` 只拥有 Electron host、短命 runner 和 Renderer 必须共同校验的 wire DTO。它不拥有进程 registry、授权规则或生命周期编排，也不依赖 Linnkit。进入 host 后，conversation、Agent run 和 tool call 仍须通过显式 mapper 校验成各自的 Runtime 名义类型；现有 Linnkit `ExecutionId` 表示前端执行流，不能复用为一条 Shell 命令的 `CommandExecutionId`。

Conversation Control 协议 4 的 `audit.llm_responses` 是既有审计的安全只读观测 DTO，
包含真实 run/child 的 attempt 结果与安全 failure 分类，以及覆盖、保留期和容量限制。
缺失、丢弃数量与 execution 归属不从历史补造；它不是新的运行状态或 pause cause 合同。
严格响应字段与握手版本一起升级，旧版本客户端不得用宽松解析绕过兼容性检查。

Project 管理的 wire 合同位于 `src/conversation-control/projects.ts`，复用 `project.ts` 的输入规则。
Protocol 7 要求每个请求和响应都有 `list / get / create / update / delete` action；旧的无 action 形态不再接纳。
删除要求 `confirm=true`，成功返回 `project_id`；非空与默认项目保护是 Project owner 的规则。
列表仍返回 ID 与名称，详情投影只将 `id` 改为 `project_id` 并移除内部 `deleted_at`；不暴露物理 Workspace。
项目事实事件由独立的 `project-mutation-events.ts` 定义，再组合进既有 mutation transport union，
不能因此把 Project 生命周期所有权放回 Workspace 文档树。

## 3. Runtime 合同迁移说明

2026-04-24 的 schemas-detach 已将 Agent/runtime 协议物理迁移到 `linnkit/contracts`，包括：

- `AiMessage`、`RuntimeEvent`、`SubRunTraceEvent`。
- `EventEnvelope`、`ExecutionTraceContext`。
- `SSEEvent`、SSE 创建函数和运行时事件创建函数。
- `DEFAULT_MAX_STEPS` 等执行内核合同。

旧的 `domain-models`、`runtime-events`、`runtime-models`、`view-models`、`execution-events`、`sse-events` 和 `sse/` 已删除，不提供兼容导出。

判断规则很简单：

- 描述“Agent 执行过程中发生了什么”的事实，放 `linnkit/contracts`。
- 描述“Linnya 产品边界交换什么数据”的合同，才考虑 `@app/schemas`。

## 4. 目录职责

| 路径 | 职责 |
|------|------|
| `src/api-dtos.ts` | Conversation 请求、响应、选项和 API 校验 |
| `src/agent-config/` | 内置 `PromptKeys`、Agent 配置 schema 与相关稳定常量 |
| `src/scalar-schemas.ts` | 各合同共用的非空文字、正整数等标量校验，只在本包内使用。同样的写法不要在各文件重复声明：zod 每多一段链式调用就多一个常驻实例，曾因此每个进程多占几 MB |
| `src/document-view.ts` | 文档元数据、块引用、文本视图和窗口裁剪合同 |
| `src/document-version-diff.ts` | 子路径 `@app/schemas/document-version-diff`：跨文档类型统一版本历史与只读 Diff 报告、10 项失败码与 64 KiB 领域摘要信封合同（不进包根） |
| `src/citation.ts` | KB/Web 等引用来源、引用元数据与上下文 DTO |
| `src/plugins/` | 插件 manifest、能力声明、发布产物和商店共享合同 |
| `src/project.ts` | Project 记录、输入与 Desktop 响应合同；不包含物理 Workspace 根或界面导航状态 |
| `src/project-mutation-events.ts` | Project 创建、更新与删除事实；不携带导航指令 |
| `src/workspace-mutation-events.ts` | Workspace 节点与文档事件，组合 Project 事件供同一传输链路使用 |
| `src/commands/` | Shell command identity、owner binding、Shell 工具参数（含仅展示的 `description`）与 process control 的严格版本化 DTO |
| `src/model-inference/` | language、embedding、reranking 的严格 typed route |
| `src/one-shot-generation/` | [一次性 AI 调用](../../docs/development/ai-calls.md)的用途、结构化输入、请求与 SSE 事件合同 |
| `src/provider-catalog/` | Provider/模型公开资料、generation 与 HTTP list/get DTO；不含 package/route/auth |
| `src/provider-account/` | Provider 账号授权状态、结果和脱敏错误 DTO；不含 token/refresh secret |
| `src/custom-api-onboarding/` | Custom API 注册、分组刷新/编辑/删除 command 与错误合同 |
| `src/document-ocr/` | Paddle layout/job 文档 OCR 的严格 typed route |
| `src/transcription/` | OpenAI Audio 与 DashScope Qwen ASR 的严格 typed route |
| `src/conversation-control/` | CLI ↔ App 的版本化 command、response、status frame、handshake 与私有连接描述合同；不含业务编排和 HTTP 实现 |
| `src/conversation/host-notification.ts` | 持久系统通知的严格属性与本地化摘要。实时、历史共用同一投影，界面消息正文为空 |
| `src/conversation/ui-message.ts` | Host → HTTP → Renderer 共用的 Conversation timeline message 判别联合 |
| `src/conversation/message-metadata.ts` | user/thought/answer metadata、answer seal 状态联合与插件 message extension |
| `src/conversation/external-sender.ts` | 经外部入口送达的消息的发件人：Host 确认的入口加调用方自报的名称（最多 40 字符、单行、无控制或格式字符）。只用于显示，不是权限依据 |
| `src/conversation-attention.ts` | 子路径 `@app/schemas/conversation-attention`（不进包根，理由同 `scheduled-tasks`）：对话停下等批准命令、等回答提问或有归用户处理的待答决策卡时的提醒事件、通知总开关设置与 Renderer 可见性上报合同。包含项目名、主类别与合并计数、决策卡号与标题、四种真实来源（仅外部入口带自报发件人），不含命令原文。 |
| `src/conversation-decisions.ts` | 子路径 `@app/schemas/conversation-decisions`（不进包根，理由同 `scheduled-tasks`）：决策卡的 Markdown 说明、结构化选项、按 `normalizeDecisionHref` 对应的图片、文件与文档、转交与答复。都不选时答复请求须有非空备注。完整卡和答复用 `materials_revision` 绑定材料确认，总览与通知使用不含材料的 `PendingDecision`。卡片属于发起它的对话和那次根运行；选方案不等于批准命令或通过任务验收 |
| `src/conversation-delegations.ts` | 子路径 `@app/schemas/conversation-delegations`：一段对话把活派给另一段独立对话的关系、每次派单的回执和每个项目的并发上限。与同一对话内的子运行（`parent_run_id`）无关 |
| `src/workbench-batch.ts` | 子路径 `@app/schemas/workbench-batch` 提供[一并确认](../../src/features/workbench/README.md)的用户清单、勾选答复和逐件结果。材料版本只在 Host 保存 |
| `src/workbench.ts` | 子路径 `@app/schemas/workbench` 提供跨项目汇总、[工作记录](../../src/app-hosts/linnya/application/workbench/README.md#工作记录)与时间格汇总、[已处理](../../src/app-hosts/linnya/application/workbench/README.md#已处理)、项目状态、任务审核和问卷读写合同。事实归各自 owner，读不到的可选来源写进 `unavailable`，“需要你”的数字等于待办条数 |
| `src/tools/ask.ts` | 问卷、答案及 `compileAnswersToText`。对话与总览用同一函数生成模型收到的回答，传入 `null` 表示跳过。Host 按当前持久问卷校验提交内容 |
| `src/conversation/attachment-ref.ts` | 会话图片附件引用、单项与整批准入预算；独立 runtime 使用公开窄入口 |
| `src/conversation/tool-message.ts` | Conversation 工具消息 lifecycle、payload 与 Renderer metadata 合同 |
| `src/conversation/presentation.ts` | durable message presentation 与请求 UI spec |
| `src/conversation/execution-notice.ts` | 运行通知安全 payload、严格 metadata、允许显示的错误信息提取；不是重试调度器 |
| `src/conversation/summary-message.ts` | durable history summary payload、Renderer 摘要进度 metadata 与 presentation identity |
| `src/conversation/message-identity.ts` | Conversation 产品 read model 的消息身份 |
| `src/conversation/visual-turn-identity.ts` | Conversation 视觉分组、timeline 与虚拟化导航身份 |
| `src/conversation/subrun-trace-summary.ts` | 父工具行上的轻量 subrun 清单与事件计数 |
| `src/conversation/file-link.ts` | 子路径 `@app/schemas/conversation/file-link`，Conversation 文件链接 resolve、reveal 和用户主动 open 的 IPC DTO、状态与失败码。open 只返回 opened 或 revealed |
| `src/tools/subrun-batch.ts` | 系统 batch 的输入、逐项结果和整体结果合同 |
| `src/tools/subagent.ts` | 通用子 Agent 协作的参数、唯一终态与正式 artifact 结果合同 |
| `src/tools/agent-todo.ts` | Linnya Todo 普通工具的参数与结构化结果合同；不是 Runtime 状态 |
| `src/tools/research-run.ts` | Research 请求、父作者/子角色文稿提交与版本身份，以及历史六子阶段 Host 结果 |
| `src/tools/taskstate.ts` | TaskState 读写参数与结构化结果 |
| `src/tools/workspace-document-read.ts` | Workspace 文档读取结果与展示判别联合 |
| `src/tools/tool-output-read.ts` | 长工具输出的续读窗口合同 |
| `src/tools/shared-memory.ts` | SharedMemory list/write 与 `resource_list(shared_memory)` wrapper 合同 |
| `src/tools/document-list.ts` | KnowledgeBase 文档列表及其历史 `resource_list` wrapper 合同 |
| `src/file-locator.ts` | `workspace:`、`conversation:`、`file:` 的 browser-safe canonical locator 合同 |
| `src/local-file-links.ts` | 桌面本机链接请求、授权回执、逐项磁盘状态与打开方式。确认和只查授权每批至多 10,000 项，选择、移交和磁盘查询至多 128 项，每个规范文件地址至多 4096 UTF-8 字节。 |
| `src/window-paste.ts` | 桌面主窗口触发一次粘贴的专用频道与回执。只报告是否已交给焦点元素或明确失败原因，不返回剪贴板内容。 |
| `src/tools/workspace-file.ts` | Workspace 文件工具 live locator、节点、分页与检索结果合同 |
| `src/tools/workspace-file-history.ts` | 旧 path 事件的严格 replay-only 合同；禁止用于 live 工具执行 |
| `src/agent-skill.ts` | 子路径 `@app/schemas/agent-skill`：给外部 Agent 的 Linnya 技能正文、核对过技能目录的 Agent 清单、判断已有副本能否覆盖的规则（只新建或更新没被改过的副本），以及设置页读取与安装的 IPC 合同。命令行 `linnya agent-setup` 与 Desktop 设置页共用这一份。 |
| `src/linnya-commands.ts` | 子路径 `@app/schemas/linnya-commands`：`linnya` 的命令目录（每条命令的可用环境与一句说明）、两处 `--help` 共用的命令一览、判断一行命令是不是在问帮助，以及在错误环境调用时的指引。外部命令行与对话 Shell 的内建命令共用这一份。登记为 `both` 的两边都能直接运行，同时是 Host 对外部调用的准入清单。 |
| `src/linnya-command-usage.ts` | 子路径 `@app/schemas/linnya-command-usage`：两边共用命令的用法全文，以及定时任务在两个环境里各自的规则。外部命令行没连上 App 时也要能给出帮助，所以文本在这里；解析与执行只在 Core CLI。 |
| `src/custom-agent-requests.ts` | 子路径 `@app/schemas/custom-agent-requests`：界面读写自定义 Agent、版本与运行改动卡片的请求/结果合同及变化频道；写入的修改人固定由后端记为用户，业务失败沿用 domain 判别联合。不进包根。 |
| `src/inbox.ts` | 子路径 `@app/schemas/inbox`，项目收件、批量确认、处理状态、已有对话引用与不含正文的提醒。跨项目待处理数与分页摘要仅供桌面总览读取。消息内容只用于项目资料，不是授权凭据。 |
| `src/scheduled-tasks.ts` | 子路径 `@app/schemas/scheduled-tasks`（不进包根，避免插件 CLI 等全量引用方变大）：定时任务的时间表、任务与运行记录（含周期脚本目录监听配置 `watch_folder`、运行态 `watch_status`/`watch_reason` 与 `folder_change` 触发源）、Renderer 请求与推送 channel、回答末尾卡片、对话列表折叠与通知合同；定时器、目录观察与名额判断只在 App Server。时间表的一句话说法 `describeSchedule`（中英文随 `locale`，语言规则与历史时间相同，一次性的日期用 `formatScheduledDate`）和与预设等价的 cron 判断 `presetFromCron` 也在这里，定时任务界面与插件共用，不各写一份。本地命令结果的一句话说法 `describeScheduledCommandResult` 由运行记录、应用内提示和系统通知共用，语言规则相同 |
| `src/user-facing-message.ts` | 可本地化用户消息与通用操作结果 |
| `src/json-value.ts` | 跨进程和插件扩展允许的递归纯 JSON 值 |
| `src/text-metrics.ts` | 文本字符/汉字计量及完整源文本与正文窗口的窄合同 |
| `src/index.ts` | 包根公共出口 |

## 5. 核心合同

### 5.1 API DTO

`api-dtos.ts` 是 renderer 与 backend Conversation API 的数据边界。它负责请求和响应的结构校验，不负责请求执行、持久化或 Agent 编排。

`promptKey` 的 wire contract 保持为字符串。内置 key 由 `PromptKeys` 提供，插件 key 则由 app-host registry 注册与校验，不能要求每个插件回到 schemas 包扩充枚举。

`ConversationOptions.host_tool_call` 是 host 主动发起单次已注册工具的通用请求合同。调用方提供非空 `tool_name`、可序列化 JSON `args`，以及可选的批次完成策略；事件 ID、tool call ID、配对 decision 和 Graph 起点均由 host/runtime 生成。该字段不把工具暴露给 Agent，也不承载具体 batch、table 或 workflow 语义。

`completion_mode` 省略或为 `continue_to_llm` 时，工具批次完成后继续当前 Agent 的 LLM 循环；`yield_after_batch` 则在完整批次产生 terminal tool output 后直接结束 run。后者适用于 CLI 等 Host 直接工具入口，不能提前跳过仍在执行的工具，也不能改变 protocol fuse 的失败语义。

`ConversationUserInputCommittedEventSchema` 是 Host durable commit 到 Renderer 的 app-level ack，不是 RuntimeEvent，也不进入 EventStore。它证明指定 conversation、message 与 append/replace operation 已原子提交。Renderer 可以预分配请求 `messageId`，但在该 ack 到达前不得把它当作 UI message；`persist=false` 的请求不产生 ack。

### 5.2 Agent 配置

`agent-config/` 保存内置 prompt key 和前后端共同读取的配置形状。

新增内置 key 时必须确认它确实由宿主共同识别。临时实验 key 必须有明确门禁和退出计划，不能演变为默认产品能力。

### 5.3 DocumentView

DocumentView 是 Editor、Workspace 工具与模型上下文之间的稳定文本视图合同。

- `markdown` 是平台内置文档类型。
- 插件文档可使用自己的稳定 `docType`，这里不枚举官方插件。
- `DocumentBlockIdSchema` 是 DocumentView 可引用块身份的唯一共享定义；ID 必须非空且没有首尾空白。
- block ID 由文档实体创建链分配。序列化、持久化读取和展示只能校验并原样透传，禁止修剪、按下标补造或从 `ref` 恢复。
- 同一文档内的 block ID 必须唯一；`ref` 只是从 block ID 确定性派生的短展示引用，不是第二身份。
- 块引用、字符窗口、截断信息必须保持可恢复和可继续读取。
- schema 只描述视图，不拥有 Editor 节点和插件内部文档模型。

### 5.4 Citation

Citation 合同通过显式 `sourceType` 区分知识库、Web、手工来源与 conversation turn，禁止消费方根据可选字段是否存在来猜来源。

搜索工具当前只产生 `knowledge_base` 与 `web` 子集；编辑器或插件的其它引用来源不应混进搜索结果合同。

`SearchResultCitation` 描述搜索 producer 的结果，`ConversationCitation` 描述 Citation owner
接纳后的完整来源。后者统一使用 Web `authors[]/containerTitle/publishedAt` 和 Knowledge
`kbId/docId/blockId`；消息 dependency snapshot 使用后者，展示、保存与复制不得降回单作者结构。
从完整文档读回的元数据不能因为经过 Conversation 而损失；缺失字段不猜补，既有来源优先规则不变。

### 5.5 Plugin manifest

插件 manifest 是插件身份、入口、兼容性、发布产物、权限与数据归属的共享事实来源。

manifest schema 只定义静态合同。插件加载、依赖解析、权限执行、安装和升级流程属于 plugin host，不在本包实现。

### 5.5.1 Markdown 图表与数字格式

`@app/schemas/markdown-chart`（根入口同样导出）拥有 `linnya-chart` 的稳定常量、八种图表的严格规格（`MarkdownChartSpec` 判别联合）、字段间规则、
唯一准入入口 `admitMarkdownChartSpec` / `admitMarkdownChartFenceBody`、canonical 序列化 `serializeMarkdownChartSpec` / `encodeMarkdownChartFence`、
统一失败 `MarkdownChartSpecInvalidError`（`MARKDOWN_CHART_SPEC_INVALID`）以及供渲染使用的只读展平视图 `MarkdownChartSpecReadView`。
后端 schema、Editor、Agent 写入和 Slides 共用它们，渲染库配置不进入规格。

可选 `palette` 选择六套单色阶（`verdant`、`teal`、`aqua`、`violet`、`warm`、`mono`）或三套多色色带（`sea`、`pastel`、`mist`）；每套八色，默认仍是 `verdant`，canonical 省略默认值。
`bar` 的 `colorBy` 默认为 `series`；`category` 仅接受单系列、非堆叠且没有系列级 `color` 的图，逐点显式色仍可覆盖。
分组、堆叠、百分比堆叠、横向条形复用 `series`、`stacking` 与 `barDirection`，不另设与这些字段重叠的样式枚举。
无边框呈现、顺序取色、少类目采样和细线可读性由 Renderer 拥有；schema 不保存 ECharts 配置或复制色值。

`@app/schemas/chart-number-format` 拥有图表数字格式（`General`、`0.0`、`#,##0`、`0.0%`、`0.0"单位"`）的识别与格式化；百分比格式把输入视为比例。
Slides 与 Markdown 图表共用，不再各留一份实现。准入上限为发布合同：已存合法规格必须始终可读回，不得直接收紧。

### 5.6 Workspace mutation

Workspace mutation 合同用于跨模块广播已发生的节点和文档变更。事件携带稳定身份、来源和变更类型，但不负责修改 workspace store 或执行副作用。

新增事件类型时应优先扩展判别联合，保证生产者和消费者都能进行穷尽处理。

### 5.7 用户可见消息

`UserFacingMessage` 以本地化 key、参数、fallback 和 diagnostic 分离用户展示与工程诊断。

- `fallback` 面向用户，不应包含内部堆栈。
- `diagnostic` 面向日志和排障，不应直接展示。
- `OperationResult` 只表达跨边界成功或失败事实，不承载业务流程。

## 6. Subrun trace summary

`SubrunTraceSummary` 是父工具消息上的**轻量索引**，只包含：

- 已出现的 `subrun_ids`。
- 每个 subrun 的事件计数。

完整 trace 仍由 EventStore 和 `linnkit/contracts` 的运行时事件持有，不能复制进列表投影。

顺序规则：

1. live 阶段按 trace 首次出现顺序追加 ID。
2. tool output 到达后，结构化结果中的 `data.subrun_ids` 成为权威顺序。
3. 权威清单中没有 trace 的 child 仍必须保留，并记为 0 次事件。
4. trace 中额外出现的真实 child 可以追加，但不能覆盖权威顺序。

该合同服务 conversation 投影，不定义 renderer 如何展示卡片。

## 7. Conversation UI read model

`src/conversation/ui-message.ts` 是 Linnya Conversation durable message 的唯一产品合同。Host projection、HTTP response、Renderer window DTO 和运行时 reader 都从这里导入，不再各自维护 role、message type 或 presentation 字符串列表。

硬性规则：

- `role + message_type` 是判别联合，不允许分别合法但组合无意义的数据。
- 每个 `message_type` 绑定自己的 payload；Host row、HTTP reader 与 Renderer admission 都必须 parse 整条联合，禁止先拆成三个 string 再猜组合。
- `ui_card` 不是 timeline message；它是 Renderer 从正式消息派生的 presentation entity。
- presentation 只允许 `message | hidden`。
- `tool_calls` payload 必须通过 `ConversationToolMessagePayloadSchema`，并携带真实 `tool_call_id`、`tool_name` 与 lifecycle 状态。
- 工具 interaction 是 strict 判别联合：`active` 保存恢复凭证；terminal 只保存 `status/submittedAt/response`。response command 的 run、interaction、checkpoint 与 resume 身份不得复制进 terminal UI payload。
- 工具 lifecycle 只允许 loading/start|update（无 `completed_at`）、success/complete（有 `completed_at`）、error/error（有 `completed_at`）。状态不得在 message 顶层重复。
- answer seal 使用严格状态联合：未 seal 的 live answer 没有 `completion_reason`；terminal/tool_call 必须 complete；interrupted 必须 incomplete。Renderer type 必须通过 `parseConversationAnswerMessageMetadata()` 与 reason 一起解析。
- 插件消息扩展唯一形状是 `ConversationMessageExtension { namespace, data: JsonRecord }`。禁止任意 metadata、函数、Date、undefined 或插件顶层字段。
- Host row 与 Renderer message 可以使用不同字段命名，但必须由同一联合机械派生并在边界 parse。
- API incoming `tool_output.metadata` 不是开放字典，只接受 `ConversationInteractionResponseToolMetadataSchema`。其它路由、活动或展示字段必须走各自已有的正式 owner，不能借 metadata 透传。

上述规则不提供历史 shape 兼容。旧 read model 应清理或重建；reader 遇到非法行必须失败，不能补字段、改拼写或生成身份。
- 非法 row 是 read model corruption，必须显式失败；不得猜类型、补身份或降级为空对象。

`src/conversation/message-identity.ts` 只拥有产品 read model 身份及明确派生函数，不拥有 Linnkit Runtime identity。Runtime 的 answer/tool/event 身份继续由 `@linnlabs/linnkit/contracts` 定义。

Tool UI message 是 Conversation 产品 read model 实体，不是某一条 Runtime event。`tool_call_id` 只在 run 内唯一，因此 Host durable projection 与 Renderer live projection 必须共同调用 `conversationMessageIdFromToolIdentity(runId, toolCallId)`；返回值同时作为 Tool `message_id` 与 `merge_key`。禁止使用首先到达的 `tool_call_decision / tool_process / tool_output` event id，也禁止用工具名、批次下标或裸 `tool_call_id` 生成 UI 身份。

`src/conversation/visual-turn-identity.ts` 是 Linnya 视觉轮次身份的唯一 owner。完整 visual turn 只能从可见 user message ID 派生，使用 `visual_turn_` 命名空间；历史窗口从 assistant 中段开始时只能创建 `visual_turn_partial_` 局部分组。完整与 partial schema 互斥，timeline index 只允许完整身份。partial 身份不得写入 Runtime fact、持久化 UI row 或 `/turns` 响应。

Runtime `turn_id` 与 Conversation visual turn 是两个实体：前者属于 Agent 执行和上下文关联，后者属于 Linnya UI 分组、timeline 与虚拟化导航。任何生产者和消费者都不得比较、复制、互相 fallback，也不得用普通 `string` 抹掉两者的类型边界。Host turn index、Renderer visual-row、Timeline 和 Virtualizer 必须从包根导入这里的类型、schema 与派生函数，禁止自行拼接 ID。

## 8. 结构化工具结果

工具 observation 是给 Agent 的文字摘要。`data` 保存持久化、审计和后续业务流程需要的结构化事实，
必须由共享 schema 校验；Renderer 只能从这些已接纳事实派生本地 presentation，不能让工具结果承担展示配置。

工具消息的 `payload.observation_truncation`（Renderer 为同名 metadata 字段）保存执行层对
observation 的外层截断事实。`ConversationToolObservationTruncationSchema` 是窄产品 DTO；Host 与 live
adapter 先用已发布 Linnkit `ObservationTruncationMeta` 接纳，再显式投影 `originalChars/previewChars`、
可选 `originalLines/previewLines` 与 `blobId`，不重新计算计量，也不把字段注入具体工具的 `data`。
字段缺省表示没有记录这一事实，不能等同“未截断”或“正文完整”；旧事实没有 blob 身份时仍保留已有计量。
源文中的 `tool_output://`、`blob_id` 或截断提示文字不是该事实的来源。这个 DTO 不改变工具自身的分页、
`has_more` 或 DocumentView 截断语义，也不让 schemas 包依赖 Linnkit runtime。

### Todo

`src/tools/agent-todo.ts` 只定义 Linnya `todo_read/todo_write` 的参数和正式 result。Todo 是可选的普通工具，不是 RuntimeEvent、Conversation metadata 或框架状态；当前值只允许从正式工具历史恢复，不提供旧快照或 observation 兼容。

### TaskState

`src/tools/taskstate.ts` 定义唯一 live TaskState、读写参数、显式字段/数组上界、8000 字符总预算和结果。live 结果不复制 conversation/instance 路由字段；消费者只能读取结构化 `taskstate`，禁止解析 observation 或 Markdown 恢复状态。旧 SharedMemory-backed 结果由独立 `HistoricalTaskState*` schema 回放，不受新增 live 预算反向约束。

### Subagent

`src/tools/subagent.ts` 定义 `subagent` 的稳定参数与 canonical 结果。插件 registry 动态拥有
`subagent_type` 的具体 enum，共享 schema 只校验非空稳定字段。`status` 是唯一终态；`subrun_ids`
提供 Conversation 父工具行的权威 child 顺序。`artifacts` 允许 Workspace VFS inode、
ToolOutputStore durable blob ref 与对话工作目录的 `conversation:` 图片 locator，不接纳
SharedMemory、Evidence 或任意 Resource URI。旧
`delegate` 不存在 executable schema；Renderer 只按历史工具名展示既有事件。

### Research document submission

`src/tools/research-run.ts` 区分两类真实 producer：父 Agent 的调查记录、初稿和修订稿使用
`run_id`，独立子角色产物使用 `subrun_id`。严格联合拒绝缺失身份、同时携带两种身份或由父
Agent 伪造独立复核。历史 `research_run` 六阶段结果继续只接受 child 产物。

`submit_research_document` 的子角色参数仅有正文，父作者参数显式包含 `stage`、
`input_documents` 与正文；实际来源版本和输出路径由 Host 绑定，不由模型自报。
父作者保存后继续运行，执行输出禁止携带终止 control；子角色成功提交必须结束自己的 run。
展示和持久化结果只保存 `data/observation`，不保存执行 control 或“全文正确”状态。
`complete_research` 单独交付修订稿及两个身份不同的独立 child 复核，保留历史 child 作者的
正式事件回放；它不把保存成功解释成内容通过。

### Web Search

`src/tools/web-search.ts` 是 `web_search` 参数和结果的唯一 owner。参数默认值、整数范围与公开工具
schema 一致；结果严格约束 query、结果数量、Evidence bundle、cache 状态，以及仅允许 Web 来源的
citation。citation ref 与 canonical URL 必须唯一，index 必须连续。producer 返回前和 Renderer
live/reload admission 使用同一 schema；卡片只消费派生 presentation。

### SharedMemory

`src/tools/shared-memory.ts` 只定义历史 Conversation 事件的严格 admission 合同。SharedMemory live
工具和 `resource_list(source=shared_memory)` 已删除；Renderer projector 仍按旧 producer 的完整 wire
shape 回放存量卡片，但这些 schema 不得重新用于注册 Agent executable。

### Workspace file

`src/file-locator.ts` 是跨模型与 Renderer 的文件地址合同 owner。它只解析、格式化地址空间，不读取文件，也不依赖 Node；`file:` 到宿主路径的转换必须留在 Node adapter。`workspace:` 和 `conversation:` 是逻辑路径，没有 query 和 fragment，`#`、`?`、`%` 是名称里的普通字符，原样出现；禁止反斜杠、空段、`.`、`..`。`file:` 必须是 canonical file URL，路径里的这些字符要转义。模型和人通常照文件名原样写，中文、空格和 `#` 都不转义，所以接收 Agent 填写的地址时用 `FileLocatorInputSchema`（或 `normalizeHostFileLocatorInput`）逐段补上转义，再走同一套准入；存下来的事实和跨进程合同仍用 `FileLocatorSchema`。Markdown 链接目标里的 `workspace:` / `conversation:` 由同文件 `normalizeMarkdownLogicalFileLocator` 逐段还原一次 percent escape（字面 `%20` 写成 `%2520`），解码后仍走 `parseFileLocator` 准入；非法编码和歧义路径段由调用方按失败处理。

`src/tools/workspace-file.ts` 是 Workspace 文件工具 live 合同的 owner。当前已收口
`list_files / read_file / write_file / edit_file / grep`：工具参数边界、最大值与公开 JSON Schema 一致；结果中的节点来源、
分页关系、命中数量均由 strict schema 接纳。文件系统 `updated_at` 允许毫秒小数，不能套用 SQLite 整数时间戳假设。
`read_file` 只暴露通用文件事实，不把 Workspace VFS 或文档插件的内部读取详情转发到工具结果。普通文本使用 1-based 行窗口：`offset` 是起始行，`limit` 是最多行数，默认/上限均为 2,000；observation 明确给出下一次行 offset，并为原文添加仅供定位的行号。显式 DocumentView 使用独立的 `offset_chars/max_chars`，两种语义不得混用。Markdown 正文窗口含已接纳引用时，VFS text 与 DocumentView
结果可成对携带 `data.citations.citations` 和 `data.citation_diagnostics`：ref 与来源身份必须唯一，index
必须连续，diagnostic 只能指向同结果的 ref。结构化 snippet 与 observation source appendix 使用同一份
预算后 excerpt，不能绕过预算。`write_file` 只保留路径、节点、
操作、文档身份与标准 diagnostics；`edit_file` 额外保留实际替换数量。Markdown edits 和插件内部写入详情
不进入公共结果。插件节点类型按稳定标识符接纳，具体 owner 与启用状态由文档类型 registry 判定。

`read_file` 的 `view` 选择读取方式，物理文件的媒体类型由 reader 按内容识别。默认 `text` 读取普通文本、图片或 PDF 文字层，`document` 仅适用于 Workspace locator 或 inode。`conversation:` 和 `file:` 下的 PDF 可用 `pages` 指定页码或范围，用 `find` 查找文字，或用 `page_image` 配合单页 `pages` 请求页图。页图不能同时查找，PDF 和图片都不接受行或字符窗口。普通文本窗口的默认值由 owner schema 在 admission 后物化，公开工具 schema 不用 default 诱导模型给图片补齐文本参数。详见[物理文件读取规则](../../src/app-hosts/linnya/application/file-read/README.md#pdf-按页读取)。

Conversation CLI 的 `audit.workspace_documents` 只交换诊断严重度计数、调用身份与截断数，
独立合同位于 `src/conversation-control/workspaceDocumentAudit.ts`。诊断 code/message/target
没有安全文本保证，均不进入导出；工具保存成功、诊断结果和内容质量不得合成一个成功布尔值。
该响应字段从控制协议 2 起必填，协议 3 起还要求 `status/watch` 提供 `command_approvals`。当前版本以 [`CONVERSATION_CONTROL_PROTOCOL_VERSION`](./src/conversation-control/protocol.ts) 为准。版本不匹配时拒绝连接，CLI 与 Host 需同步升级。

`grep` 新 producer 的 `truncated` 表示搜索范围或匹配输出不完整，不只是命中条数达到上限。索引的 `truncated_files` 必须包含缓存复用后的前缀覆盖事实；零命中仍有可能未搜全。字段形状不变，历史响应 reader 不追溯拒绝旧的矛盾结果。完整性由 Workspace VFS producer 与真实 SQLite 业务测试保证，不由 schema 猜测未保存的历史覆盖范围。

### Workspace document read

`src/tools/workspace-document-read.ts` 使用 `presentation.kind` 判别联合：

- `blocks`：稳定 block ID、ordinal 与 Markdown 文本。
- `outline`：稳定 item ID、层级和子节点标记。
- `text`：保持原样的文本窗口。

文档身份、类型、名称、截断标记与 cursor 都是正式字段。插件私有材料只能进入 `details`，不能在 Renderer 建第二套展示 shape。列表项缺 ID、ID 重复或 cursor 与截断状态矛盾时必须失败。

结构化 Workspace 阅读只保留一个正式合同：

- `WorkspaceDocumentReadResultSchema` 属于 `read_file(view="document")` 的结构化结果，cursor 为 `nextOffset`。
- Workspace DocumentView provider 可在内部结果顶层携带成对出现的 `citationSources/citationDiagnostics`。这些字段只描述当前正文窗口的已接纳来源与安全诊断，不包含 Agent turn 的全局 citation index；`read_file` facade 把它们映射为公开 `data.citations/citation_diagnostics`。

Renderer 复用底层工具卡时只能消费正式结构化结果。admission/projector 测试必须传入真实完整结果；只返回 `kind` 等哨兵字段的 fake 无法覆盖协议一致性。

### Tool output read

`src/tools/tool-output-read.ts` 定义独立续读窗口：blob identity、字符范围、总字符数、cursor 和 `window_text` 必须严格一致。`next_offset` 是第一个未读 UTF-16 字符偏移；行范围只服务展示，不能推断 `has_more`。因此单个源行可以跨多页，所有窗口按 cursor 拼接后必须等于原文。合同不接受 `offset_line/max_lines/max_units/next_offset_line`。它是一次新的工具结果，不冒充原工具卡，也不从 observation 重建文本。

## 9. Subrun-batch 合同

`src/tools/subrun-batch.ts` 是系统发起 batch、正式 `subrun_batch` 工具与 renderer collection 之间的共享 DTO。工具实现位于 `src/tools/agent_control/subrun/batch/`，只注册到 host ToolRegistry，不进入 AgentDefinition 的模型可见工具清单。

### 9.1 输入

每个 task 必须显式携带：

- 顶层 `worker_prompt_key`：本批 child runs 共用的已注册 Agent prompt key。

- `unit_id`：调用方业务单元身份。
- `subrun_id`：child run 稳定身份。
- `description`：用户可识别的任务描述。
- `prompt`：交给 child 的自包含任务内容。

同一 batch 内 `unit_id` 和 `subrun_id` 均必须唯一。正式消费者不得从 ID 后缀推断任务位置或归属。

### 9.2 逐项结果

逐项状态为：

- `completed`：child 正常完成。
- `failed`：child 执行失败。
- `cancelled`：child 被取消；该事实不能降级成普通失败。

每项结果保留输入身份、描述、完整 final answer 与可选错误。完整结果供 UI、回放和后续业务使用，不应整批复制进 Agent observation。

### 9.3 整体结果

整体状态为 `completed`、`partial`、`failed` 或 `cancelled`。schema 会验证：

- `subrun_ids` 与 `results` 的 ID 顺序完全一致。
- `total`、`succeeded`、`failed`、`cancelled` 与逐项结果一致。
- 整体状态与逐项状态组合一致。
- 结果中的 `unit_id` 与 `subrun_id` 不重复。

`data` 保存完整结构化事实；`observation` 是提供给父 Agent 的有界摘要。schema 验证两者形状，具体截断和摘要策略由 `src/tools/agent_control/subrun/batch/` 的正式聚合函数负责。

### 9.4 生产者与消费者

- 正式聚合：`src/tools/agent_control/subrun/batch/`。
- 正式 renderer：`apps/renderer/domains/conversation/features/subrun-collection/`。
P1 兼容脚手架已在 P4 删除；固定三项、环境开关、conversation 前缀和 ID 后缀协议从未进入共享合同。

### 9.5 `write_to_table` 输出

`src/tools/write-to-table.ts` 定义声明式 `write_to_table` 工具的正式输出合同。main 工具负责产生该 JSON，renderer 的 live subrun consumer 通过 `readWriteToTableOutput` 读取 `content/mode`；表格坐标仍以 host 预绑定的 `unit_id` 为准，工具输出中的可选 `row/col` 不参与正式写回定位。

该工具是 `table_ai_fill` child 的最终产物出口，因此生产输出同时携带 `control.terminateRun=true` 与 `control.finalAnswer=content`：一次成功写入后结束当前 child，并把真实写入文本交给父 `subrun_batch` 聚合。这个 control 只作用于当前 child Graph；父 `subrun_batch` 仍不得携带 control，必须回到调用方选择的父 Agent 生成总结。表格系统批次使用无工具的 `system_batch_summarizer`，避免已完成写回后再次执行文件工具。

## 10. Reader 与校验约定

对外部 `unknown` 数据应优先使用本包提供的 schema 或 reader，不要在消费方重复手写字段解析。

- 正式边界使用 Zod `parse`，让非法输入显式失败。
- `safeParse` 只允许用于“无数据”和“非法输入”本来就是不同业务分支的可选探测，不能用于历史兼容、shape guessing 或静默降级。
- 不得用不安全类型断言绕过校验。
- reader 只做结构收敛，不执行网络请求、写 store 或触发业务副作用。

`readSubrunTraceSummary` 返回空 summary，是因为它服务可渐进出现的投影状态；subrun-batch reader 返回 `null`，是因为调用方必须区分“尚无结果”和“存在合法结果”。不要把两种语义混用。

## 11. 导入与公开出口

本包使用 Zod 4，并与 Host、CLI 和插件的 schema 依赖保持同一主版本。JSON record 显式声明
字符串 key；递归 JSON schema 同时声明输入和输出类型，不能用 `unknown` 丢失调用方的输入合同。
允许缺省的外部字段必须显式标记 `optional`，不能再依赖 `z.unknown()` 的旧隐式可选行为。
对外错误继续由各 owner 投影为稳定错误码和字段路径，不直接暴露 Zod 内部 issue 结构；嵌套 union
的分支路径需要补回外层路径。只有本地诊断需要区分缺失与类型错误时才启用 `reportInput`，不得将
原始 issue 写入日志或 wire 响应。

被独立 esbuild 制品内联的 schema 使用 `import * as z from 'zod'`，让构建器能裁剪未使用的
Zod API 与语言资源；通过重导出的 `{ z }` namespace 导入会扩大该制品的依赖图。

应用代码一般从包根 `@app/schemas` 导入公共合同。Electron Main 及其依赖从 `package.json#exports` 声明的子路径取值，避免启动时初始化全部合同。纯类型导入仍可使用包根。限制依赖范围的仓外消费者也使用公开子入口。Cloud 当前只消费 `@app/schemas/model-inference` 与
`@app/schemas/document-ocr`，不得改为内部源码路径或从包根随意扩大依赖面。

禁止直接导入 `packages/schemas/src/*` 内部路径。新增子入口必须同时更新 package exports、CommonJS/ESM 构建和类型产物，不能只依赖 monorepo tsconfig 别名碰巧可用。
系统图片准入等独立 runtime 应从 `@app/schemas/conversation/attachment-ref` 读取附件预算，避免把完整
Conversation API、Command 和模型配置合同带进插件 CLI 或 worker。

Agent/runtime 类型必须从 `linnkit/contracts` 导入，不允许在 `@app/schemas` 恢复兼容别名。

## 12. 变更纪律

修改共享 schema 前必须先识别所有生产者、消费者和持久化数据，并安排同一变更中的数据清理或 read model rebuild。

### 新增字段

- 只有真实跨端需求才能新增。
- 必须明确必填、可选和默认值；参与身份、routing、cursor 或 lifecycle 的字段不得 optional。
- 必须同步生产者、消费者、reader 和业务测试。

### 修改或删除字段

- 先审计数据库、EventStore、tool output、IPC 与插件 manifest 中是否已有存量数据。
- 不允许只改 TypeScript 类型而不改运行时校验。
- 不允许通过宽泛 union、passthrough 或随意 optional 掩盖迁移问题。
- 破坏性变更必须在启用新合同前完成显式数据清理、迁移或可重建 read model 的重建；运行时不保留双合同兼容窗口。

### 禁止事项

- 禁止 `any` 和不安全断言。
- 禁止把 domain 内部状态提升成全局合同。
- 禁止在 schema 中加入网络、store、数据库或 UI 副作用。
- 禁止复制 Linnkit runtime 合同。
- 禁止在 Host、Renderer、timeline 或 virtualizer 中重写 visual turn schema、手拼 visual turn ID，或把 Runtime `turn_id` 当 visual turn。
- 禁止让 schema 反向依赖应用层、renderer 或具体工具实现。
- 禁止为旧字段、旧 payload、未知 type 或缺失 identity 添加 fallback。

## 13. 构建与验证

`pnpm --filter @app/schemas dev` 同时监听 CommonJS 和 ESM，启动时清理本包生成物。ESM 编译后执行正式
specifier 修正；两种格式和 runtime exports 校验均完成才向开发会话发送首次成功事件。不能只监听 CJS、让
Renderer 或 ESM 消费者继续使用历史产物。独立 build/pack gate 仍是发行合同的验收入口。

`build:schemas` 和 `pack-smoke` 通过本包的 `prepare:runtime` 准备产物。在本地全量 CI 的同一份干净检出里，首次准备清空 `dist` 并完成构建。后续消费者直接对已编译的公开入口执行导入验收。`pack-smoke` 每次都打包、解包并从独立消费目录验收。独立构建与定向检查每次从头编译。

常用门禁：

- 构建包：`pnpm --filter @app/schemas build`。
- 验证真实 tarball：`pnpm --filter @app/schemas pack-smoke`。该命令只在临时目录生成制品，不发布到 npm；它会验证
  Cloud 所需子入口的 types/CommonJS/ESM 产物与真实运行时解析，并拒绝源码、测试实现和测试声明进入 tarball。
- 包构建会对账全仓业务 import 与 package exports，并检查 types、CommonJS、ESM 产物及真实运行时加载；新增正式子入口时不得只依赖 tsconfig 别名。
- 运行 Conversation schema 业务测试：`pnpm exec vitest run packages/schemas/src/conversation`。
- 检查全仓类型基线：`pnpm run guard:tsc-baseline`。
- 检查包边界：`pnpm run guard:agent-boundary`。
- 检查 Conversation 身份与投影旁路：`pnpm run guard:conversation-contract`。

测试应验证真实合同规则，例如非法输入拒绝、唯一身份、顺序、计数和状态一致性；不要为字段声明或 README 写快照测试。

## 14. 相关文档

- Agent/runtime 公共合同：[独立 Linnkit 仓的 `src/contracts/`](https://github.com/linnlabs/linnkit/tree/main/src/contracts)。
- Linnkit 集成说明：[`docs/integration/README.md`](https://github.com/linnlabs/linnkit/blob/main/docs/integration/README.md)。
- Conversation 活动 / subrun 系统规范：[`docs/conversation-platform/10-subruns.md`](../../docs/conversation-platform/10-subruns.md)。
- 正式 subrun renderer：`apps/renderer/domains/conversation/features/subrun-collection/README.md`。

### 命令审批控制与卡片身份

`conversation-control/commandApprovals.ts`定义`command_approvals`查询与回复，复用Commands的choice、request ID和pending projection。status的审批数组是必填事实，不从tool loading或命令文本猜测。protocol 9起list响应必带`external_approval`（外部调用方此刻能否批准；不能时带一段给Agent转告用户的`message`），reply可带只随`deny`出现的`deny_reason`，批准被挡下时返回错误码`approval_requires_user`。pending投影必须有实际Agent run、原工具调用和command execution身份；terminal卡片投影必须有Agent run。后者由持久化owner从已有terminal identity读取，不需要迁移或猜测历史数据。审批page snapshot属于同一App版本的临时IPC，不保存为历史消息。

Custom API 的模型发现响应由 Host 补齐容量和图片能力，并携带 `confidence`；这些字段在共享合同中必填，
Renderer 不再自行补另一套默认值。发现响应中的未知外部数据由 Model Discovery 准入解析，HTTP 网关只校验正式 DTO。

自定义 API 分组刷新响应携带 `added_model_ids`、`removed_model_ids` 与偏好清理待恢复标记。
空远端快照可以移除全部模型，但不等于删除供应商连接；空分组的编辑/删除响应允许零模型 ID。
Renderer 以正式删除结果清理本地目录与用途绑定，再重读投影，不能把列表同步失败解释成 Host 未提交。

## Markdown 图片合同

`src/markdown-image.ts` 统一前后端图片准入、文档内引用和 Pending 来源快照。`caption` 为默认空字符串、单行、最多 200 字，与 alt/title 独立。新增来源仅为 Host 已接纳的会话图片，持久化正文不得保留 `conversation:/` 或 `linnya-image://` 临时引用。后者只用于 Markdown 投影与写入协议；完整来源由文档快照恢复。未知引用和混排图片明确拒绝。

控制协议 8 的 handshake 必填实例源码目录、分支与当前审计档位；源码 CLI 在命令前核对目录。`audit_level` 查询或修改所连源码实例的新 run 默认档位，`off` 保留读取和切档能力，生产 Host 拒绝。

`DocumentImageAssetSchema` 是受管图片跨进程结果的唯一合同，保存媒体类型、尺寸、字节数、内容哈希与 data URI；Host 插件合同从该 schema 推导类型，Renderer 在接纳 IPC 结果时执行 parse，不读取物理文件路径。`width/height` 保持原始编码尺寸身份，`displayWidth/displayHeight` 必填并表达应用 EXIF 方向后的显示尺寸；等比布局消费显示尺寸，不能借此改变资产账本或历史引用的完整性校验。

文本单位合同由 `src/text-units.ts` 拥有：中文按 code point、连续 ASCII 字母/数字按词，空白与合同列出的标点不计数；截短不拆英文词或代理对。Editor、知识库、工具输出和插件 SDK 从公开入口复用，不能维护第二份标点表或计数规则。

块引用合同 `src/block-reference.ts` 拥有短 ID 字符表、摘要字节编码、前缀与格式校验。身份按原字符串的 UTF-8 计算 SHA-256，不 trim 或改大小写；Web Crypto/Node crypto 留在各端适配，随后调用 refIdFromDigest。批量碰撞检测与候选查找仍属调用方，迁移不改变已有短 ID。


### 基础纯函数与独立制品

对象判断复用 `@linnya/foundation`。Schemas 的双格式构建通过 TypeScript project reference 消费 Foundation 的声明，并由 `scripts/inlineFoundation.mjs` 只内联所用的基础函数。其余 schema 子模块和 zod/semver 的既有模块边界不变。

Foundation 只作为开发依赖；合同 tarball 的运行不依赖工作区源码或未发布包。修改基础纯函数后必须重建并执行 `pack-smoke`，同时验证 CommonJS 与 ESM 的实际导出。


开发 watcher 同时观察 Schemas 与 Foundation 源码。基础函数实现变化即使不改变声明，也必须重新生成内联运行代码；两种格式、路径修正与实际导出检查全部成功后才发送 `build-ready`。只有首次启动清理产物，后续刷新复用不清空目录的 `build:runtime`。

### 运行用途模型快照

`ModelPurposeSnapshotSchema` 只记录一次运行的嵌入、PDF OCR、图片识别与图谱抽取模型 ID，复用设置页的有效选择。四项都存在，`null` 表示该用途不可用；整个快照缺省表示发起方没有提供用途配置，不让后端猜测默认模型。严格合同拒绝端点、API Key 等额外字段。它随请求与 RunDescriptor 冻结，子运行继承原选择，恢复不重读新设置；不包含重排等本消费链未使用的用途，也不授予推理权限。

## 语义字段存储值

`@app/schemas/semantic-field-values` 定义基础存储类型、选项、归一化、改型和撤回用的纯值转换。语义层和插件合同的内存端口共享这些规则。数据库事务、历史、权限和保存筛选归 [Core 语义层](../../src/domains/semantic-layer/README.md)与 [Host 标签管理](../../src/app-hosts/linnya/application/semantic-schema/README.md)。
