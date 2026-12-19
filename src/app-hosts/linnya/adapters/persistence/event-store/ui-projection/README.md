# Conversation UI Projection

本目录把已 admission 的 Linnkit Runtime facts 投影为 Linnya 的 disposable Conversation UI read model。它不拥有 RuntimeEvent 定义，也不拥有 Renderer 组件。

权威合同是 `@app/schemas`：

- `ConversationUiMessageSchema` 约束完整 Host → HTTP → Renderer row。
- `message-metadata.ts` 约束 user、thought、answer payload 与 answer seal 状态。
- `tool-message.ts` 约束工具 identity、status、phase、时间和结果。
- `presentation.ts` 约束 durable presentation。

`projectEvent.ts` 与 `toolProjection.ts` 是生产入口，`types.ts` 的 row 联合只能从上述产品合同派生。`sqliteApplier.ts` 在落表前校验，`sqliteUiMessagesReader.ts` 在出表时再次校验。非法行必须失败并通过 disposable projection rebuild 处理，不允许读取期兼容、字段补造或 shape guessing。

### 工具结果和思考正文的物理来源

在 Host schema v72 中，工具卡保留身份、排序、状态、参数和展示元数据。其正文及结构化结果分别通过 `content_event_id` 和 `data_event_id` 引用提供该值的事实。普通结果来自 `tool_output`，交互表单来自 `requires_user_interaction.form`。提交审批时保留原表单；缺省 data 的后续输出可以更新正文并沿用此前的结果。两列分别引用 `events.id`，并建部分索引以支持事件删除时的外键检查。

从 v73 起，思考消息保留同一行和第一次出现的排序，每次正文更新把 `content_event_id` 指向本次 thought 事件。合并用的思考消息 ID 可以与该事件 ID 不同。

增量写入和按会话重建都使用 `sqliteUiMessageRow.ts` 的行编码。分页 SQL 在同一条读取语句内按来源主键和调用归属连接事件，装回完整工具卡后校验公开 DTO。来源无效会报告消息和事件身份。Renderer 继续消费同一个窗口 DTO 与实时 SSE 合同。原始事实回放及断点恢复继续走 EventStore。

### 工具输出截断

`tool_output.metadata.observationTruncation` 经 Linnkit 的正式 schema 接纳后，显式投影到工具
payload 的 `observation_truncation`。blob 身份、字符与行计量从事实原样挑选；它描述外层 observation
治理，不改写工具业务 `data` 的分页信息。字段缺省只表示未知，不能从正文标记补造或解释为未截断。
旧 disposable row 若已丢失该字段，仍可读取且视作未知；普通 reload 不触发 rebuild，也不自动回补旧 row。
现有显式 rebuild 从原 Runtime fact 恢复，原事实也缺省时保持缺省；本字段不要求全库强制重建。
interaction 回复沿用原工具正文，因此同时保留原截断事实。

`__tests__/toolObservationTruncation.integration.test.ts` 验证真实 SQLiteEventStore append、Runtime fact、
SQL row、Host SSE、Renderer live/reload 与 rebuild；非法 metadata 必须拒绝本次写入且不结算原 loading 工具。

### 引用与时间线

Citation-bearing tool output 在增量 append、Subrun history projection 与全量 rebuild 时，经 Citation domain
正式 admission 后写入 `conversation_ui_citation_facts`。`sqliteCitationFactIndex.ts` 只拥有 SQLite 规范化、
按 ref/消息时点查询和派生生命周期；scope 冲突、来源身份与 dependency closure 仍归 Citation domain。
窗口读取禁止重新扫描和解析完整 tool history，也禁止在索引缺失时 fallback。

索引保存 `@app/schemas` 的完整 `ConversationCitation`，不是搜索卡片的单作者/站点摘要。Web 的作者数组与刊名、知识库的 `kbId` 经同一 admission 原样保留；展示摘要不能反向用于重建来源快照。同 scope/ref 的首次快照、跨 scope 来源冲突及消息时点可用性规则保持不变，不拼接不同取得版本的字段。

Host Schema v67 清空旧引用 sidecar，并把已有 UI projection 标记为 pending；正式 rebuild 从原始 main tool events 和 Subrun trace 重新接纳。没有运行期旧/新 JSON 双读，ready 之前窗口不交付不完整缓存。原始事实缺失的字段不能补造，文档已经保存的旧引用不由此迁移改写。

Tool row 的 `message_id` 与 `merge_key` 必须相等，并且只通过 `@app/schemas` 的 `conversationMessageIdFromToolIdentity(run_id, tool_call_id)` 生成。`tool_process` 是否持久化、哪类工具事件先到以及一个 decision 是否包含 batch，都不能改变 UI 实体身份。旧事件 ID 体系不兼容；合同升级时物理清理 disposable rows，再从 immutable Runtime facts 重建。

新增或修改消息 variant 时，必须同一变更更新：共享 schema、Host producer、Renderer mapper/live projector、`uiProjectionParity.spec.ts` 以及 `scripts/guards/conversation-contract-guard.mjs`。工具时间必须来自 RuntimeEvent timestamp，禁止在投影器使用 `Date.now()`。

Subrun trace 历史端点直接消费 Linnkit `SubRunTraceKind` 与完整 `RuntimeEvent` schema。显式 kinds 只做业务筛选；未指定 kinds 时必须校验 parent 下的全部 trace，非法事实直接失败。禁止恢复手写 envelope guard、Host 私有 kind enum 或默认 SQL 白名单。

工具 read model 的 `loading` 不是可在 reload 时修补的临时状态。`tool_call_decision` 可以为同批全部调用建立 pending UI row，但每个调用必须由 Runtime 主链的 `tool_output` 结算；普通串行 ToolNode 在取消时负责给未启动 calls 发布 error output。`run_execution_metrics` 只投影 run 性能与 outcome，不扫描或关闭工具行，避免 Host projector 成为第二个工具生命周期 owner。

父工具的 `subrun_summary` 由两个正式输入合并：terminal tool data 的 `subrun_ids` 决定稳定顺序，
紧凑 trace history 的绑定保留已开始但未交付结果的 child。history projector 与本 owner 的窄
`projectSubrunSummary` 入口在同一 SQLite 事务内维护索引、语义项和 revision；不把 ephemeral
trace 写成 Runtime fact，也不创建不存在的父工具 row。首帧只保存身份，此后的逐 chunk 不写表，
计数表示持久化的语义项数量，因此可以小于 live 帧数。rebuild 从现有紧凑 history 恢复该索引。
工具 error、cancel 或空结果不能清除已有 child；child 的终态始终由其正式 lifecycle 决定。

`readWindowRefresh` 在一个 SQLite 读取事务中比较正式 projection revision 并读取当前有界窗口、citation dependency closure 和分页元数据；版本未变不读消息行。保留首行锚点，只有调用方当前覆盖尾部才追加新行，不能用新 tail 取代历史阅读范围。

所有 ready 窗口同时携带 `latest_context_usage`，作为窗口外的历史 Prompt 快照。输入框当前用量独立估算。来源仍是当前 user_input payload，
通过 `idx_conversation_ui_context_usage` 部分索引按 sort_seq 取最近一条成功快照；不建立第二份持久化用量表。
它允许来源用户早于尾页甚至整个保留窗口，不改变 messages/cursors。字段使用共享 `ConversationContextUsageSourceSchema`，
不存在成功快照时返回 null；截断与 rebuild 自然改变其来源。

**轮次从哪条消息开始**：普通用户消息开启一轮，运行中途的插话不算。Host 也会自己起运行（例如派出去的对话交回结果、
决策卡有了答复），这时没有用户消息，由叫醒它的那条系统提醒开启一轮：Host 在事件 metadata 里写下 `opening_notification_id`，
投影据此在该提醒上标 `opens_turn`，并把这次运行的 `agent_work`、`context_usage` 写到它上面。同一次运行顺带送达的其他提醒不开启新一轮。
口径只有一份：SQL 侧是 `collapsedTurnRows.ts` 的 `TURN_ROOT_SQL`，界面侧是 `functions/isTurnRootMessage.ts`，改一处必须同改另一处。

窗口读取可以声明“按收起的轮次读取”（`collapse=true`，附 `full_turns` 与 `kept_tools`）。`collapsedTurnRows.ts` 按界面折叠的同一口径划分轮次（从一条开启轮次的消息到下一条；见下文“轮次从哪条消息开始”），结算为 completed、有非空最终回答且有过程行的轮次算可收起；其中调用方没有要求完整读取的，思考、叙述、通知、摘要和非交付成果的工具调用不进窗口，分页与 `has_more_*` 都按看得见的行计算。相邻的收起轮次并成一个 sort_seq 区间，条件长度不随对话轮数增长。ready 窗口携带 `foldable_turn_ids`（窗口范围内可收起的轮次，含被要求完整读取的）。不声明时行为不变。`refresh` 的 `scope_changed=true` 表示收起范围变了，revision 相同也重读。

所有 ready 窗口还携带 `leading_turn`：窗口第一行之前最近一条开启轮次的消息的 `root_message_id` 与 `agent_work`，窗口从会话开头开始时为 null。长运行只读尾部时，这一轮是否正常结束写在窗口外的那条消息上；只读这一条，不为它扩大窗口。

### 重建失败

启动维护重建某段对话失败时（例如旧工具结果形状被引用接纳拒绝），`projectionRebuildFailures.ts` 在 `conversation_ui_projection_failures` 记下失败时间和截短的原因，投影保持 `pending`，下次启动照常重试；任何入口重建成功都在提交 ready 的同一事务里删除该记录。读取函数仍只返回 `preparing`（CLI `messages` 合同不变）；History HTTP 的窗口端点（tail/before/after/around/refresh）在 `preparing` 且有记录时改答 `409 { success: false, status: 'unavailable', conversation_id }`，界面据此停止等待并说明这段历史无法显示。turn index 与 subrun trace 只在窗口 ready 后读取，仍答 `preparing`。
