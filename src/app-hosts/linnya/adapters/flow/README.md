# Linnya Flow Adapters

Layer: `app-host`

本目录是 Conversation 后端请求的应用层编排边界，拥有 run admission、RuntimeEvent publisher、EventBus 消费、SSE 传输和 EventStore 持久化。生产暂停、无消息继续、原 child 与恢复资源合同统一见 [run-resumption](../../application/run-resumption/README.md)。

## 1. 模块边界

Flow 负责：

- 接收 start / interaction response / pause / continue / cancel；
- 为每次 transport 创建 EventSequencer、EventBus 与 SsePort；
- 通过 RunSupervisor 建立逻辑 run 的唯一控制权；
- 持久化 incoming facts；
- 为 Graph 注入 RuntimeEventSink 与 `RuntimeEventCommitPort`；后者复用同一有序 persistence 队列，在 fan-out 前提交需要强一致的 durable fact；
- 从同一 EventBus 分发 realtime 与 durable persistence；
- 在 durable 事实写完后更新 run 终态；
- 发送 transport completion。

Flow 不负责：

- Graph 节点业务规则；
- RuntimeEvent 公共 schema 与治理规则；
- 在 Host 重新映射、聚合或补造 Graph 已创建的事实；
- Renderer 的消息投影和 active conversation 选择。

[历史用量估算](./context-usage/orchestration/createConversationContextUsageReader.ts) 沿用运行接纳和默认上下文构建，
与 Graph 共享 [Runtime Assembly 的默认估算器](../runtime-assembly/README.md)。切换模型、追加或截断后仍重读历史，
按本次模型和工具集重算预算，并用历史中同一模型最近一次真实用量换算。最近一次完整估算只供同一会话、同一元数据与相同模型配置的请求复用。
逐条估算期间定期让出事件循环，让其他请求有机会继续执行。同一估算的并发读取共享进行中的任务，
只有全部计量完成后才返回结果。分段不限制单条长消息的处理时间。

## 2. 执行链

一次写入对话的 foreground 或 auxiliary 执行遵循固定顺序：

1. Router 建立当前 HTTP/SSE transport；
2. FlowOrchestrator 准备 incoming events 与 history；
3. RunSupervisor 原子注册 start，或 claim 原 wait-user run 的 resume；
4. Host 绑定正式 `run_id / lane / visibility`、创建 RuntimeEventPublisher，打开同编号的 root RunSession；
5. incoming user input / interaction tool output 先 durable commit，生产 start 与注册同事务；
6. resume claim 在提交交互响应时 activate；
7. Host session 确认用户输入提交后，向持久前台连接发接纳 `run_status`，再分发已提交的输入事实、派发 Runner；
8. AgentRunner 只在 publisher 前补充 execution-scoped 非路由 metadata（运行错误/重试及对应 child trace 的 `notice_execution_id` 绑定当前 sequencer，供冷重载辨别展示归属，不参与控制或模型上下文），并将该 runtimeEventSink 与基于同一 persistence 队列的 durable commit port 注入 Graph；
9. Graph 发布的每个 RuntimeEvent 进入 EventBus；
10. SsePort 与 RunEventPersistence 独立消费同一 envelope；
11. 生产 Graph 将步骤事实与 checkpoint 同事务提交；drain 成功后先写 completed，再释放恢复输入；awaiting_user 保留原等待断点，Host 此时才写等待态；
12. Host 在 drain 后发布收尾 `run_status`；
13. Host 发布 `transport_end`，结束当前 transport 并关闭 EventBus。

首次准备先执行 Agent Registry 的新运行可用性接纳。旧入口可保留 definition 和历史身份，
同时通过 `newRunUnavailableReason` 拒绝 start；该检查必须先于运行注册、替换旧暂停运行
和 incoming facts 提交。resume / continue / persist-only 不执行此检查，仍使用原身份。
例外是定义已删除的旧版深度研究身份（`RETIRED_DEEP_RESEARCH_AGENT_IDS`）：start 同样以
`AGENT_NEW_RUN_UNAVAILABLE` 拒绝；continue 与 interaction response 在恢复兼容检查之前取消原根运行并返回
`AGENT_RETIRED`，HTTP 拒绝体带同名 `error_code`，不换用其它 Agent 续跑。原运行兼容性检查拒绝时
`RunRuntimeCompatibilityError` 带 `RUN_RUNTIME_INCOMPATIBLE`，HTTP 控制拒绝体同样带 `error_code`，
原运行与断点保持暂停。

首次准备通过 Registry 调用可选 `requestAdmission`，接纳规则归具体 Agent；Flow 不判断研究
或其它业务。接纳后的 Host 请求交给后续冻结，持久化后的准备只刷新 context history，保留原
请求和 effective options。resume 跳过此扩展点，仍从原 descriptor 恢复。

首次准备按请求里的项目编号从数据库读取[项目信息](./orchestration/createProjectMetadataReader.ts)（名称、描述、[本地文件夹](../../../../domains/projects/README.md#本地文件夹)），再交给上述接纳。
会话归属和运行准备都以请求顶层的 `project_id` 为准。未指定时才用 `options.project_metadata.id`。
两个编号冲突时，不沿用其他项目的名称、描述或文件清单，即使当前项目已不存在也一样。
定时任务、命令行和外部 Agent 只带编号，得到的内容与界面发起的运行相同；界面随消息带来的名称和描述不作数。
读到的内容随请求冻结，continue / resume 不重读，所以改动从下一条消息生效。
冻结的本地文件夹只用来告诉 Agent 位置；命令能不能写进去，由[命令执行](../commands/shell-runtime/README.md)在每条命令启动时重新读取。项目已不存在时保留请求自带的同项目内容。
上下文用量估算使用同一个读取端口。

首次准备还会读取 AgentDefinition 的可选 `hostEntry`，在 run admission 前生成并校验固定工具
入口。参数规则由声明的用例拥有，Flow 只要求工具名及 `yield_after_batch` 与声明一致；实际
执行继续使用现有 host-forced ToolNode。descriptor 保存接纳后的工具请求，继续、审批响应和
持久化后的 history 刷新均不重新求入口参数，不把阶段调度交给首次模型输出。

Foreground cancel command 有额外完成屏障：`RunSupervisor.cancel()` 只表示 abort 已触发且 cancelled 控制态已写入，不表示正在执行的 ToolNode、execution settlement 与 Host persistence 已收口。`FlowOrchestrator` 按精确 runId 读取持久身份并等待原 Flow execution 完成 drain 与 Host finalize 后，取消 HTTP 才能返回成功；Renderer 只可在成功响应后读取 durable window / subrun trace。自然完成可能先于取消，成功响应因此明确区分 `cancelled` 与 `already_terminal`，并携带真实 `terminal_status`。纯 `awaiting_user` 没有在途 execution，可以直接取消；但 resume 从 claim 前就必须登记新的 completion，即使 RunRecord 在 incoming fact 持久化期间仍显示 `awaiting_user`，cancel 也必须等待该 resume transport 完整收尾。RunRecord 状态不能替代 Host execution registry，active-run 列表也不能作为 cancel admission。

主控和用户同时停止被派运行时，取消回执无法单独证明谁先改变了状态。[派活规则](../../application/conversation-delegation/README.md)读取运行记录的取消原因。进程内主控操作传入专用身份，HTTP 和外部 CLI 的自由文本即使同名也保留为外部来源。

incoming facts 与 generated facts 的写入入口不同是有意设计：incoming facts 在执行前已经存在并需要先提交；generated facts 必须从 RuntimeEventPublisher 进入 EventBus。自动 compaction 的 `history_summary` 仍是 generated fact，但为保证 durable-before-fanout，会先由 `RuntimeEventCommitPort` 在同一队列完成提交，再由唯一 publisher fan-out；EventBus persistence consumer 按 fact ID 去重。两者不能互相 fallback，也不能写出第二份摘要事实。

应用装配层必须通过 `FlowRuntimePersistencePort` 把同一个 Linnkit EventStore 与同一游标生成器显式交给 Flow。FlowOrchestrator 不读取进程全局 EventStore，也不自行创建 MemoryEventStore。RunSupervisor registration 与 EventBus persistence 必须消费这一个注入实例；incoming facts 虽经 ConversationPersistencePort 写入，但它与 Linnkit adapter 必须连接同一个底层事实库。

父运行的 abort 必须当场触发 Command owner 的 `endAgentRun`，不能等 Graph 或阻塞的 Shell 返回后才开始停止。取消与正常终态共享同一个收口 promise；命令进程、CLI 派生工作与输出都结算后，最外层执行栈才释放停止屏障。正常 `wait_user` 继续保持原暂停语义。

### 2.1 无对话的独立运行

文档审阅需要工具与多轮推理。显式关闭持久化且未指定对话的请求由 [独立运行规则](./functions/isStandaloneRun.ts) 识别。Host 用新生成的根运行编号作为 Linnkit 的路由范围，固定走辅助通道且不投影到对话。它不查对话历史，不创建会话、对话运行、恢复描述或事件，也不写需要对话外键的 Audit 信封。模型和工具结果仍经 EventBus 送给当前请求。批注由文档工具按自己的业务规则保存。

同一个 Supervisor 在 [RunRegistry](../persistence/run-registry/sqlite-run-registry.store.ts) 的 `standalone_agent_runs` 登记控制态，保留按编号取消、完成屏障和[费用账](../token-accounting/README.md)。连接关闭会中止独立运行。工具轮次之间仍使用 Graph 断点，先结算终态再释放断点。独立运行只用于无需暂停、交互或子运行的任务，异常重启时按[恢复规则](../../application/run-resumption/README.md#存储与释放)收口，不重放工具。带真实对话编号的辅助请求仍归原对话，断开只停止投递。

## 3. 唯一生成事实链

生成事实只允许走：

`Graph / Host fact creator → RuntimeEventPublisher → EventBus → consumers`

RuntimeEventPublisher：

- 使用 Host admission 决定的正式路由身份；
- 校验 EventBus 与 EventSequencer 属于同一 execution；
- 创建唯一 EventEnvelope；
- 返回附着身份后的 `RoutedRuntimeEvent`；
- 维护当前 execution 的 published journal，供 FlowExecutionResult 与 transcript 使用。

已删除的旧实现不能恢复：

- AgentEventBridge；
- StreamCollector；
- collector-only / persistence-only queue；
- run 结束时 append missing events；
- Host 对 wait-user 的 type cherry-pick；
- AnswerNode 的 Host 侧完整答案重组。

## 4. Realtime 与 Persistence

SsePort 和 RunEventPersistence 是 EventBus 的平级消费者。

| 消费者 | 输入 | 职责 |
|---|---|---|
| SsePort | EventEnvelope<RuntimeEvent> | 按 governance 过滤，使用共享 mapper 投影 SSE，添加 Host render hint |
| RunEventPersistence | EventEnvelope<RuntimeEvent> | 按 governance 过滤，按发布顺序串行写入 root run |
| Run result journal | RuntimeEventPublisher 返回事件 | transcript、结果检查、run 状态所需的当前 execution 事实视图 |

消费者只能读取 payload，不能修改、重新编号或重建事实。

`SSESink` 是 transport DTO 的单向出口，签名固定为 `ConversationRealtimeEvent → void`。它不能返回 RuntimeEvent、不能被 Graph 注入，也不能被 benchmark / testkit 当作事实收集器；观察、评分和持久化必须读取 publisher journal 或 EventBus 中的 routed fact。

Graph mapper、bridge 与 local state 不持有 routing identity。它们只创建事实草稿并调用必需的 runtimeEventSink；Graph journal 只保存 sink 返回的 routed fact。缺 sink、sink 发布失败或 journal 收到未路由事件都必须中止 execution，Host 不得从返回结果补发。

RunEventPersistence 的首个写入错误会阻止后续写入；drain 将错误传播给 AgentRunner。生产可恢复运行保留最后提交边界并暂停，不能留下 completed 假象；未装配恢复能力的内部 Host 仍按 failed 结算。

## 5. 答案、工具和 WaitUser

- chunk 与完整 final answer 都由 Linnkit LlmNode 主链发布；
- 完整 final answer 与实时 chunk 使用同一个 answer_id；
- final answer 通过 EventBus 同时进入实时与持久化，不存在 collector-only 版本；
- tool process 通常只实时，tool output 作为 durable fact；
- WaitUserNode 发布唯一 interaction RuntimeEvent；Host 只从 publisher journal 读取该事实更新 RunSupervisor；
- resume 使用原逻辑 run_id，但当前 transport 拥有新的 execution_id；
- response command 的 `runId / interactionId / toolCallId / checkpointRevision / resumeToken` 只交给 RunSupervisor claim；Host 通过 `interactive-run/functions/buildInteractionResponseIncomingEvent.ts` 创建 terminal `tool_output`，其中 interaction 只含 `status / submittedAt / response`；
- `approved` 不得只把裸 `{ "action": "approve" }` 当作模型 observation。Host 在上述 committed fact 边界明确投影“用户已经批准、等待条件已经满足、不得重复请求同一确认”；结构化 `data` 和 `metadata.interaction` 仍保存原始事实。`submitted / modified / skipped` 继续保留工具 owner 组织的领域 observation，避免 Host 覆盖问卷答案或修改内容；
- 对话内的辅助运行使用独立 runId、`lane=auxiliary`、`visibility=none`，不能进入正文。无需工具和历史的文字生成走[一次性调用](../../application/one-shot-generation/README.md)。
- `user_input.metadata` 的 `user_quote` 与 `mentioned_agents` 由 HistoryBuilder 从当前用户消息带进 Agent 请求，也写进用户消息 payload 供历史读取。编辑重发和重新生成以新消息的 metadata 为准，不沿用旧消息的。

### 5.1 运行中插话

- `pending-user-inputs/pendingUserInputRegistry.ts` 是待送达插话的唯一 owner：App Server 内存、按 conversation + runId 归属，状态为待送达、送达中、已送达。不落库，与输入框草稿一致不跨重启保存。
- `flow.router.ts` 的 `POST /runs/:runId/steer`、`.../steer/:inputId/withdraw`、`.../steer/drain` 只给 Desktop Renderer；`FlowOrchestrator.steerRun` 只接纳本对话 `pending / running / awaiting_user` 的前台 root run，其余返回 `accepted=false`，由客户端改发新消息。
- AgentRunner 在 start、continue、resume 三处把同一个 registry 的 `portFor(runId)` 交给 Linnkit。Linnkit 在一批工具结算后取走插话，写成 `user_input`（`delivery=mid_run`），与工具边界同一次提交；提交成功才确认送达，失败时退回待送达。
- run 停下时没送达的由 Renderer 调 drain 一次取回，Host 不自行转成下一次 run。
- `persistence/claim-revocation-notices` 为原对话保存领取结束通知。前台根运行在回复起点用 `request.fences`、工具批次结算后用 `pendingNotificationPort` 送达，同一个事件 ID 随断点提交并结清队列。只有用户插话进入 `pendingUserInputPort` 及草稿撤回、取回流程。详见[领取结束通知](../../../../../docs/conversation-platform/08-lifecycle.md#381-领取结束通知)。
- 用户可见语义（送达时机、等待用户、暂停与结束后的去向）见 [08 §3.8](../../../../../docs/conversation-platform/08-lifecycle.md#38-运行中插话)。

### 5.2 Host 持久输入

[后台送达](../../application/conversation-delivery/README.md)复用 `PendingNotificationPort`。Host 在空闲时通过 `nextDetached` 的进程内参数指明批次，入口为模型节点，空查询不复制上一条用户消息。起点围栏与断点一起提交。普通用户发送仍从用户节点开始，可一并接纳积压消息。后台接纳只可取代送达请求明确指定的中断断点。提交前按运行编号、暂停状态和停下时间核对原运行，随后由同一事务条件更新。用户已停止或继续时保留投递，不能转为普通新建。后台接纳不得重新创建已删身份。HTTP 请求不能设置批次、名额回调或权限上限。

## 6. 身份与并发

| 身份 | owner | 用途 |
|---|---|---|
| conversation_id | 请求与 conversation domain | 数据归属 |
| turn_id | 当前用户轮次 | 消息聚合 |
| run_id | RunSupervisor admission | checkpoint、控制态、事实归属 |
| execution_id | EventSequencer | 当前 transport / resume 尝试 |
| lane | Host admission | foreground、auxiliary、child |
| visibility | Host admission | conversation、parent-trace、none |
| answer_id | LLM answer creator | chunk 聚合 |
| chunk seq | streaming adapter | 单答案内顺序 |
| execution_seq | EventSequencer / SSE mapper | 整个 execution 到达顺序 |

核心身份必须是正式字段，不得藏在 metadata，也不得从当前 active controller 猜测。

## 7. Transport-only 信号

`user_input_committed` 是 incoming fact durable commit 后的确认，不是新的 RuntimeEvent；它不会再次进入 EventBus 或持久化。

前台运行无需等模型首包即可控制。新发送在 `user_input_committed` 后投影注册状态 `pending`，回答交互在原 run 激活后投影 `running`，无消息继续在恢复暂停运行后直接投影 `running`。三者均在请求模型前携带本次 `run_id / execution_id`。接纳和收尾各用独立事件 ID，避免同一连接去重时丢失收尾。接纳回执只走当前 SSE，不写事件库，不用于仅保存消息或辅助运行。

上下文压缩的 start / end / error 是 SSE-only UI 进度信号，callback 只能发这些 presentation。Context Manager 只创建纯压缩计划与 pending `history_summary` draft；Graph 的 `commit_context_compaction` 在重建 Prompt 通过容量接纳后，先调用 AgentRunner 注入的 `RuntimeEventCommitPort` 完成 routing admission、落盘与 ack，但不 fan-out。成功后 Graph 才发送 `end(summary_id=history_summary.id)`，并通过既有 RuntimeEventPublisher 发布同一摘要事实；persistence consumer 按 fact ID 去重，随后主 Provider 才能执行。Renderer 用该精确 ID 归并 progress 与 durable summary，不按 run 或“最近一条”猜测。提交失败必须形成 `start → error`，不得出现 end、summary 或主调用。durable commit 成功后不可回滚：生产 progress callback 必须 no-throw，SSE transport 失败只记录日志；后续 publisher 异常可以让 execution 失败，但不能再发 summarization error 或删除已提交摘要。

压缩生成、校验或重建失败使用 `llm.context.compaction_failed` / `llm.context.compaction_insufficient` 进入标准 execution settlement，最多结算一份 durable error fact。软阈值失败且原 Prompt 合法时可以继续；严格超限、无可替换区段或提交失败必须阻止主 Provider。Renderer 仍只看到原有摘要进度与 `history_summary`，没有新的工具卡、设置项或交互入口。

execution 收尾固定分为三层：

| 对象 | 属性 | 唯一 owner | 用途 |
|---|---|---|---|
| `context_usage_snapshot` | ephemeral RuntimeEvent | LlmNode + execution-scoped Host enrichment | 每次成功 Prompt 后实时刷新；不持久化、不按工具补发 |
| `run_execution_metrics` | durable RuntimeEvent | execution-settlement feature | 记录 outcome、duration 与最终 context usage，参与实时投影和历史重建 |
| `run_status` | SSE-only | RunSupervisor / Host session | 接纳时提供控制身份，收尾时在 durable drain 后投影权威状态 |
| `transport_end` | SSE-only | Host session | 关闭当前 execution 连接，不推断 run 终态 |

run admission 前失败使用 `transport_error`；run admission 后失败使用 durable RuntimeEvent `error`。Graph 内部的 `admit_prompt_capacity` 属于已接纳 execution 的 Provider 前容量门禁，超限以 `llm.prompt.input_budget_exceeded` 走后者，不调 Provider、不发成功 `context_usage_snapshot`。Host 和 Renderer 都不得在另一条分支补造业务终态。

## 8. 关键模块

| 模块 | 职责 |
|---|---|
| `flow.orchestrator.ts` | start、resume 与前台运行控制的公开入口 |
| `orchestration/createFlowRunExecutor.ts` | 一次执行的接纳、派发与 Host 收尾，包含断点、传输及完成屏障 |
| `flow.host-session.service.ts` | per-execution EventBus、publisher、SsePort、root RunSession、transport 收尾 |
| `flow.agent-runner.service.ts` | Graph bootstrap 与 execution 用例编排 |
| `execution-settlement/` | metrics 发布、persistence drain、RunSupervisor 状态落定 |
| `flow.runner-handoff.ts` | Host 到 runner 的窄契约 |
| `pending-user-inputs/` | 运行中插话的待送达列表、撤回与取回；Linnkit 送达端口的 Host 实现 |
| `flow.runtime.ts` | 应用装配层到 Flow 的 Supervisor、CostCollector、Runtime EventStore 与 cursor 窄端口 |
| `agent-runner/runEventPersistence.ts` | EventBus durable consumer 与 drain |
| `agent-runner/summarizationEventEmitter.ts` | 自动压缩的 SSE-only 进度 callback；不发布 `history_summary` |
| `flow.persistence.ts` | incoming / generated event 的 EventStore 事务端口 |
| `incoming-events/` | wire incoming event 校验、资源提交与 RuntimeEvent 物化 |
| `interactive-run/` | foreground run 查询、resume / cancel contract |
| `interactive-run/orchestration/stopConversationFlowActivity.ts` | 对话删除前停止全部 Flow root、等待 Host completion 并复查 child |
| `interactive-run/orchestration/foregroundAgentRunActivity.ts` | App 更新前列出执行中的前台根 run 并经 `pauseRun` 批量暂停；结果按暂停后的持久状态归类，不取消任何运行 |

`interactive-run/orchestration/flowExecutionCompletionRegistry.ts` 是 cancel command、对话 cleanup 与原 Flow execution 之间唯一的进程内完成屏障。它不替代 RunSupervisor、不保存持久业务状态，也不允许用 timeout 猜测 settlement。start 在 RunSupervisor admission 后立即登记 `runId + conversationId`；resume 在 claim 前登记，使 claim、incoming commit、activate、runner settlement 与 Host finalize 属于同一屏障。Supervisor 的精确 run 查询是异步的，必须保留查询前后捕获到的 completion；active running/pending run 缺少注册记录必须在取消前直接失败。自然完成从 active 列表消失不是失败，按持久 run 终态返回 `already_terminal`；run 不存在或 conversation/parent 身份不匹配仍必须失败。

对话 cleanup 必须在持久 cleanup job 阻止新 admission 后调用 `stopConversationActivityAndWait()`。它处理同一 conversation 的全部 foreground/auxiliary root；Supervisor 已先写取消终态时仍等待按 conversation 捕获的 completion，纯 `awaiting_user` 才允许没有 completion。cleanup job 的失败重放不能依赖内存 registry：每轮通过 RunSupervisor 按 conversation/status 读取持久 `runs`，重新发现带 `originalSource=flow` 的 failed/cancelled root，并从 checkpoint clear 到 cost release 幂等重试。生产 completed 先写终态再释放恢复输入；启动用例按仍存在的根描述重试释放，不扫描或复活已清理的成功历史；仍在 Host finalize 的 completed execution 由 pending completion 的 runId 精确补查。只有 typed `RunNotFoundError` 与成功 completion 共同出现时才忽略取消竞态，其他取消错误不得吞掉。全部 root 完成后还要复查 registered child；child 仍活跃说明父链没有按合同收口，必须失败。该能力只证明 Flow/Host 收尾，不证明任意 CLI 进程树为空，也不能替代未来 Commands activity owner。

Flow 主体与 Host settlement 是显式的两个阶段：无论主体成功或失败，都先完成 Host finalize 并结算 completion，再统一返回结果或抛错。两阶段同时失败时必须保留两份错误上下文；禁止在 `finally` 中抛错覆盖原始 execution failure。

## 9. 开发规范

新增 RuntimeEvent 或修改数据流时：

1. 先在 Linnkit contracts 和 governance 确定合同；
2. 明确事实创建者与字段 owner；
3. 只把 runtimeEventSink 注入事实创建边界；
4. realtime 与 persistence 只能增加消费者，不能增加事实源；
5. run 终态必须等待 persistence drain；生产 completed 先持久化，再清理 checkpoint，释放失败留待启动重试；
6. metrics → drain → terminal cleanup / run status → transport end 的时序不得改写；
7. cancel success 必须等待原 execution 完成事实 drain 与 Host finalize；resume completion 必须覆盖 claim 前到 finalize 的完整区间，RunSupervisor 的 `awaiting_user/cancelled` 记录都不能冒充该完成屏障；cancel 与自然终态竞争时必须返回真实 terminal status，禁止用 active 列表缺失制造 409；
8. 对话 cleanup 必须枚举全部 foreground/auxiliary root，并在 root completion 后复查 child；不能只复用 foreground UI 投影或逐 child 等 Supervisor terminal；
9. start、resume、auxiliary、child 都要验证 identity 与 visibility；
10. 更新 Graph README、Linnkit realtime 接入文档、Conversation architecture；
11. 增加真实业务链测试，验证 live / durable parity、wait-user、自动压缩 durable commit port、并发隔离与失败传播；修改 incoming fact 或 Conversation UI payload 时必须经过真实 SQLite 事实写入、UI row、SSE 与 reload 读取，不能用 mock persistence 代替生产投影。
12. Flow 集成测试必须让 incoming 与 generated facts 进入同一个底层测试 Store，并从 history/replay 结果断言业务事实；禁止依靠未装配的进程 fallback Store 让测试偶然通过。
13. composition root 必须把同一个 runtime scope 同时交给 FlowOrchestrator、AgentRunner 和 registered child invoker；执行过程中不得再次查询全局 Store、Supervisor、CostCollector 或 AuditPort。
14. `registeredChildRunInvoker` 由 AgentRunner 注入 root ToolContext，递归 child 继承同一实例；缺端口必须在 child admission 前失败。

## 10. 禁止项

- 禁止 AgentRunner 或 Graph 直接调用 transport sink。
- 禁止 Host 手写第二套 RuntimeEvent → SSE mapper。
- 禁止从 realtime sink 回收 RuntimeEvent，或让 sink 返回额外事实。
- 禁止正常业务事实绕开 RuntimeEventPublisher。
- 禁止 mapper、Graph local、bridge 或 execution-scoped metadata wrapper 附着 routing identity。
- 禁止 `TickOutput.newEvents`、collector 或 Graph result 维护平行事件集合。
- 禁止结束时批量补写 Graph returned events。
- 禁止以 event.id 去重掩盖双事实源。
- 禁止 publisher 后修改 payload。
- 禁止吞掉 schema、publisher、persistence 或 lifecycle 错误。
- 禁止以 conversation active state 替代 run / execution identity。
- 禁止辅助 Agent 与正文 Agent 共享 runId、checkpoint 或 visibility。
- 禁止用 mapping metadata 在 hook、runner 和 settlement 之间偷渡关键返回值。
- 禁止将 EOF 或 transport close 当作 run completed / failed。
- 禁止 cancel HTTP 在原 execution 的 durable drain / Host finalize 之前返回成功。
- 禁止用 active-run 列表判断精确 cancel 目标是否存在，或把自然终态竞争返回成 409。
- 禁止在 EventStore adapter 临时补建缺失 run；缺 run 是生命周期错误。
- 禁止 FlowOrchestrator、runner 实现或测试执行逻辑从进程全局读取另一套 EventStore；全局 getter 只允许出现在应用 composition root 或测试 fixture 装配层。
- 禁止 root 与 child 分别捕获不同批次的 Supervisor、EventStore、Audit、Telemetry、CostCollector 或模型输入端口。
- 禁止模块级 child invoker、运行时懒初始化和缺端口时创建 Memory runtime。

## 11. 回归门禁

修改 Flow 数据流至少验证：

- Provider chunk 到 live final answer，再到 durable final answer；
- 工具前答案段、工具事件、工具后答案段的顺序；
- wait-user 立即可见、切会话重载、提交 resume；
- AbortError 保留 partial final answer，不生成普通 runtime error；
- persistence drain 失败时生产 run 暂停，未装配恢复的内部 Host 为 failed；
- foreground 与 auxiliary 同时运行不串消息；
- wait-user resume 在 claim / incoming commit 期间并发取消时，cancel 不得先于该 Host execution finalize 返回；
- 多 child trace 归属正确；
- 两套 runtime scope 并发运行时，root/child 事实、生命周期与审计完全隔离；
- root 与 child 的 compaction 都必须先 durable commit `history_summary` 再调用主 Provider；commit 失败、硬超限无候选和 wait-user resume 后再次压缩均不能产生双事实；commit 后 publisher 失败仍保留已提交摘要；
- SSE 答案 seq 与 execution_seq 独立；
- Host Flow 与 Renderer projection 的端到端流程。
- 运行中插话：工具批次中、等待用户时、最后一次模型调用中到达，撤回、暂停与取消，送达后实时与重载一致、模型恰好看到一次。用 `pnpm -s scenario run steer` 与 `pnpm -s scenario fuzz` 跑 Flow 场景（[构建与测试](../../../../../docs/development/build-and-test.md#agent-运行场景)）。

不要用组件样式、README snapshot 或旧内部类调用次数代替业务测试。

`__integration-tests__/flow.file-edit-feedback.integration.test.ts` 使用正式 Workspace
写入与编辑、SQLite 和 Flow，比较同批 10、11、12 次工具的执行结果与下一次 canonical
模型请求，成功及失败正文必须按调用 ID 完整送达。实时 SSE 和重载工具消息同时对照
持久化事实；不能只用“文件已改”或“历史里有回执”证明模型已收到执行反馈。
工具批次配对由正式 npm Linnkit 负责，Host 不设置同参编辑成功缓存或第二套配对补丁。

`__integration-tests__/flow.research-lead.sqlite.integration.test.ts` 使用正式 `research_v1`、
通用 `subagent`、Workspace 文件工具与 SQLite，验证父写初稿和修订、子读取稿件与来源并各自
保存评审、模型与思考级别继承、产物引用及独立轨迹的重载。测试还覆盖 child 完成后父工具
尚未接纳时恢复原委派而不重复调用或写入，以及取消传播到实际 child。
固定材料边界通过任务提示传递，不改写普通工具权限；child 普通完成也不认证产物齐备。
当前研究职责及已撤回的阶段提交、输入版本锁和双评审认证见
[Research owner](../../application/research/README.md)。上游模型使用固定脚本；运行前需要按
开发文档独立安装依赖并构建 parser WASM。这些测试验证工程执行合同，不证明模型遵守研究
方法或文章结论正确。
