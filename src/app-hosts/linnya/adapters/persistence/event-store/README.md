# EventStore Host Adapter

## 功能

这里是 Linnya backend 的 conversation persistence host adapter。它负责：

- 提供 `IEventStore` 协议
- 用 `SQLiteEventStore` 把 runtime events 落到 SQLite
- 从正式事实增量维护并可全量重建 `conversation_ui_messages`
- 向 Conversation HTTP API 提供经过共享 schema 校验的窗口 read model
- 提供 conversation 相关 schema provider 给 Electron 主进程数据库初始化链
- 持久化会话列表元信息，例如标题、项目归属、置顶状态与列表排序时间

## 边界

- owner：host adapter
- 作用域：Linnya backend conversation/history/flow 持久化链
- 不属于 runtime-kernel
- 如果未来迁移到其他产品或独立仓库，这一层应由新宿主替换或复用

## 文件树

```text
event-store/
├── README.md
├── index.ts
├── event-store.interface.ts
├── conversation.schema.ts
├── conversation-schema.provider.ts
├── schema-providers.ts
├── sqlite.implementation.ts
├── functions/
└── ui-projection/
```

## 开发注意事项

- `events` 是唯一 durable 事实表；`conversation_ui_messages` 是可重建 UI read model，回放、审计和 Agent context 只能依赖 `events`
- sibling `citation-ref-claims` adapter 拥有 Conversation 级命名控制状态；它不是 event fact，也不是可重建 UI
  read model。EventStore projector 不得读写该表；
- `events.id / type / run_id / ts` 与 `runs.conversation_id / parent_run_id` 是存储身份的唯一 owner；`events.payload` 只保存 `turn_id`、routing presentation、metadata、version 和事件类型专属 body，不复制公共身份 envelope
- Assistant 事件的 Provider 回放数据只存于事件专属 body 的 `provider_continuations`；每项必须携带 `schema_version` 和完整 producer route identity。v58 已删除旧匿名 `reasoning_details`，EventStore 不双读、不猜测回填
- `subrun_trace_runs / subrun_trace_items` 是 parent trace 的紧凑历史 read model，不是 RuntimeEvent 事实表；只保存完整语义项，不能反向替代 child facts 或 lifecycle
- EventStore、rebuild 与 UI projector 只接收 `RoutedRuntimeEvent`；缺 routing identity 的事实不属于当前合同
- `conversations.is_pinned / pinned_at` 是历史列表排序语义，前端不能用内存状态替代
- 会话发起入口 `origin` 保存在 `conversations.metadata`，唯一写入方是 `materializeOriginConversation`，唯一读取口径是 `functions/conversationMetadata.ts` 的 `readConversationOrigin`（历史列表与项目对话查询共用）；读到未知值显式失败，不当作普通会话
- `ConversationListItem.project_id` 是 scoped history 的归属契约；列表和 metadata 都必须透传，不能只在查询条件里使用
- 旧 `conversations.metadata.mode` 已退役，不迁移也不清洗；读取列表、metadata 或继续写入都保持原 JSON 与其他键不变
- 持久化资格统一走 `requirePersistableRoutedRuntimeEvent(...)`；`ephemeral` / `tool_process` 直写必须失败
- `RunSession` 参数只做 conversation/run 一致性校验；事件身份只读顶层正式字段，不从 metadata 或 session 补齐
- `runs.kind` 只有 `user_input | agent`：前者是 Host 用户输入事实批次，后者是 Agent run；权威定义在 `../definitions/conversationRunKind.ts`，EventStore 与 RunRegistry 禁止各自定义字面量
- Host row、HTTP DTO 与 Renderer window message 的唯一产品合同是 `@app/schemas` 的 `ConversationUiMessageSchema`
- 非规范 stored event 或 read-model row 必须显式失败；禁止在读取主链恢复 routing、改写字段、猜 message type 或补造 ID

## 数据流

1. `DatabaseService` 通过 `schema-providers.ts` 注册 conversation schema
2. `SQLiteEventStore` 在单事件短事务内写 `events`、资源关联和 `conversation_ui_messages`；ephemeral `subrun_trace` 不经过这条事实写入链
3. `ui-projection/projectEvent.ts` 从正式事实产生当前 UI row，`sqliteApplier.ts` 负责落表
4. `ui-projection/sqliteCitationFactIndex.ts` 在 append/rebuild 时规范化 main/Subrun citation facts，窗口按 ref 查询
5. `ui-projection/rebuildConversation.ts` 使用同一 governance 和 projector 从 `events` 重建 disposable read model
6. `sqliteUiMessagesReader.ts` 将 SQL row 解析为 `ConversationUiMessageSchema` 后提供分页 API
7. `HistoryService` 从 `IEventStore` 读取事实事件和元数据；Flow 与上下文用量经 `readEventHistory` 按前台范围读全分页
8. `Flow` 通过最小 persistence port 调用 `ensureConversation / openRunSession / appendEventToRun`
9. sibling `../subrun-trace-history/` 的 parent trace projector 串行写紧凑历史；首帧保存 child 绑定，语义项保存正文，同事务同步父工具的轻量索引与 UI revision。历史 reader 按父工具与具体 subrun 查询并重建公开 trace DTO

Citation producer 的 ref 分配不经过上述 event projection：Host allocator adapter 在工具执行期对
`conversation_citation_ref_claims` 做独立短事务。claim 在工具结果之前落盘可能留下未被正文消费的保留号，
但同来源会永久复用，且不会制造错误来源映射；禁止为了回收短号把跨 domain 工具执行塞进 EventStore 事务。

## 工具历史窄投影

`readConversationToolHistory` 只投影指定会话、指定工具的正式 decision/output 身份、调用参数、终态和
`error_code`。它是现存 facts 的只读查询，不是另一份状态、UI read model 或 Audit。调用侧使用 schema
约定的 canonical tool_calls / args 形态；不会解析错误文字来补分类。SQL 过滤并排序后逐行返回，正文、
observation、错误文本以及其他工具的大参数不进入调用方内存。按调用身份/事实时间排序，允许调用侧
以固定大小状态聚合并去重；每次查询范围限于指定 conversation，包含其正式 child facts。

Host Web adapter 用此投影生成访问反馈；业务分类及用户文案仍归 Web owner。持久化入口的正式事件
校验继续生效，本读取不重建完整 RuntimeEvent，不能供 Agent 上下文回放或替代 storage codec 的完整读取。
删除/截断与重载直接反映到查询；没有单独计数需要同步或清理。

`readConversationWebSourceUrls` 是另一条只读窄投影：只从当前会话（含 child）成功的
`web_search/search_web/web_read` 输出读取 `data.citations.citations[].url`，以及成功读取的
`data.resources[].url`、受管原件的 `data.file.requestedUrl/finalUrl`。查询逐条交付
`runId/toolCallId/url`，不把正文、observation、错误或模型请求参数带入调用方；也不扫描任意
JSON 字段里的 URL。它仅回答地址是否曾被正式结果交付，不证明当前页面可读或内容可信。
URL 身份归一和具体提示由 Host/Web owner 负责；没有新缓存、索引或可独立漂移的状态。

`readInteractionReplies` 用事件类型索引找到 `requires_user_interaction`，按运行索引查同一工具调用随后提交的 `tool_output`。只取原表单和终态交互，按答复事件时刻翻页，避免解析无关工具的大段输出。执行结算与无指标尾段的读取见[工作记录](../../../application/workbench/README.md#工作记录)，根运行的结束时间索引用于排除过早结束的候选。单项目汇总通过对话先限定运行，`idx_events_run_metric` 只索引执行结算，按运行和时间定位，避免读取其他工具事实。

## 对话的 Agent 汇总

`readConversationRunAgents` 按对话汇总 `kind = agent` 的运行由哪些 Agent（`agent_spec_id`）完成，根运行与子运行
分开计数并给出最近开始时间；范围是一个项目的全部对话或单个对话。它只读运行事实，不判断哪些 Agent 是内部能力，
也不决定显示名；“谁回复过”的口径由[项目对话](../../../application/project-conversations/README.md)定义。

## UI 投影不变量

- 增量写入与全量 rebuild 必须复用同一 routing admission 和事件投影规则。
- 只有 `lane=foreground / visibility=conversation` 的 UI-eligible facts 可以进入 Conversation 主 read model。
- child/auxiliary facts 可以持久化，但不能成为 foreground message 或进入后续 foreground Agent context。
- `RuntimeEvent.id`、`answer_id`、`tool_call_id` 与产品 `message_id` 按正式映射使用，不允许互相 fallback。
- presentation 只允许 `message | hidden`；`ui_card` 不属于 durable timeline message。
- `error / llm_retry` 投影为安全的 `execution_notice`，按 run 与 retry identity 合并一轮重试；不以错误文本作身份，也不保留任意 Provider details。已有 error facts 可正式重建为通知；不进入模型上下文。
- child 重试与错误仍只走 compact trace，不混入父正文；终态与实时使用相同 payload。
- 工具 row 必须携带严格 `ConversationToolMessagePayload`，不能从 observation 或旧 payload 恢复。

合同升级不保留历史兼容。若存量不满足当前 schema，应清理或从规范 facts 重新构建；若 facts 本身不规范，则拒绝读取并显式报告数据问题。

写入、读取、截断重算、Linnkit range 与 UI rebuild 统一通过 `functions/runtimeEventStorageCodec.ts`。写入时移除 `id / type / conversation_id / run_id / parent_run_id / timestamp`；读取时用 SQLite 行身份重建事件，再执行正式 `RoutedRuntimeEvent` schema 与持久化资格校验。payload 重新出现任一身份字段都表示绕开 codec，必须显式失败。

这是新库破坏式合同，没有完整 payload 双读、格式探测或 migration fallback。旧开发库必须重建；不能在 parser 中根据 JSON 形状猜格式。

v73 的工具决策可以在磁盘上只保留一份参数对象。只有顶层 `args` 与 `payload.args` 序列化完全一致时，写入端才记录共享标记并省略后者。恢复、回放及 UI 重建通过同一 codec 还原两处字段；参数缺省、不同的值、批内顺序和模型原始参数串各按原事件保存。

Linnkit adapter 的 `PersistedEvent` 只有 `eventStoreId + event`。`eventStoreId` 是存储分页游标，`RuntimeEvent.id` 是业务事实身份；两者不得互相 fallback。adapter range 必须经 Host storage codec 重建完整事件，不能直接解析 payload body。

## 开发数据与诊断边界

默认开发运行态由应用级 [Development Data Lifecycle](../../../application/development-data-lifecycle/README.md)
校验 epoch；SQLite 是否属于受支持版本由 [Host 数据库基线](../../../../../electron-main/services/database/migrations/README.md)
在初始化前判定。Conversation 不建立第二套 epoch，也不提供按表或按领域的 reset。
开发数据不兼容时使用 `pnpm run dev:data:reset` 整体隔离默认 `_dev_data`；外部 Workspace 不属于该命令的重置范围。

当前不在每次启动时增加全库事实审计：写入、事实读取和 UI row 读取分别复用各自正式校验边界，
启动维护只重建缺失或 pending 的 read model。epoch/schema 版本准入不保证当前库的每行数据均合法，
ready 缓存也不能证明全部原始事件已重新校验；遇到当前版本坏事实，应通过失败事件身份定位写入方，不能猜测修复。
如需全库诊断，应以实际故障样本和扫描成本单独评估。

启动维护按会话重建。某个会话失败时，维护任务记录该会话的失败原因，继续处理其余会话。
历史窗口仍在准备且查到失败记录时，HTTP 接口返回 `unavailable`，界面提示这段历史无法显示。
下次启动会重试仍待重建的会话，成功后在同一事务内清除失败记录，窗口恢复可读。
详见[历史窗口一致性模型](../../../../../../docs/conversation-platform/03-persistence.md#23-一致性模型)。

列表归属固定为：指定 `projectId` 查询该项目，未指定查询 Linnya 助手的无项目会话。
`project_id IS NULL` 是合法产品事实，不能作为坏数据清理，也不能把缺失项目参数扩展为查询全部项目。

## RunId 约定

- [无对话的独立运行](../../flow/README.md#21-无对话的独立运行)由本模块的 schema provider 建立 `standalone_agent_runs`。仅 RunRegistry 合并读取两类控制态，独立根运行用自身编号隔离事件路由，不打开对话 RunSession。`runs` 的对话外键、历史与活动查询保持原义。
- 对话 Agent 的根运行先由 Linnkit `RunSupervisor` 登记，再用已登记的 `runId` 打开写入会话。一次性文字生成没有 `runId`。
- `SQLiteEventStore.openRunSession()` 只打开已存在 run；如果 run 不存在，说明上游生命周期错了，应直接失败。
- host-only 路径：只能通过 `beginRunSession(conversationId, runId, metadata)` 使用显式 runId 创建，不允许存储层自己生成平行 runId。
- RunRegistry 保存 root/child Agent run 时固定写入 `agent`；Host incoming 事实才能显式创建 `user_input` run。两者不得通过 event 类型、metadata 或 payload 猜测。

## 持久输入与独立对话

建表入口同时装配[后台送达表](../conversation-delivery/schema.ts)和[派活关系表](../conversation-delegation/schema.ts)。首次派单复用身份物化动作，标题、所选角色、派单和队列同事务落库。被派运行仍是独立前台根。删除被派对话、主控对话的不同语义见[主控派活](../../../application/conversation-delegation/README.md)。

## 相关文档

- [`ui-projection/README.md`](./ui-projection/README.md)：Runtime fact 到 disposable Conversation UI read model 的权威投影边界
- 独立 Linnkit 仓的 `src/runtime-kernel/README.md`
- `src/app-hosts/linnya/adapters/flow/README.md`
- `src/features/conversation/history/history.service.ts`

### 无 Runtime 身份的客户端提示

发送未被接纳、HTTP/连接、Renderer 投影、控制请求及本地校验失败，不能伪装成 RuntimeEvent，也不能补造 run/turn。`conversation_client_notices` 保存严格白名单的客户端报告。允许 `run_id/turn_id=null` 的 timeline variant 只有 `client_notice` 和 `command_permission_change`（用户修改对话命令档位的记录，见 [对话命令权限](../../../application/conversation-command-permissions/README.md)）；两者都按接纳时的事件锚点重建。它不改变运行状态、重试预算、模型上下文或 `total_events`；与具有真实身份的 `execution_notice` 分开。

接纳以 notice UUID 幂等，在同一事务写事实和 UI 投影。排序锚定接纳时最后一个真实 event rowid，而不是相信客户端时钟。重建通过该锚点合并产品提示和 Runtime 投影；原始 Runtime events 仍是运行和上下文的唯一事实源。截断移除相应 UI 行并保留不可见的幂等 tombstone，避免离线客户端补送让已删除历史复活；删除整个 Conversation 同步清理所有 notice（包括 tombstone）。

HTTP 窄入口由 `features/conversation/client-notices` 拥有，只接纳错误类别、操作、可选 HTTP 状态及客户端观察时刻；不接受自由文本、供应商响应、stack、模型配置或客户端声明的运行身份。迁移 v66 仅重建可再生 UI 表以支持此独立 variant，不改写 Runtime facts。


`readRunToolDeliveries` 只投影指定 conversation/run/tool 的新式正式工具参数与成功 data，用于 Host 结果接回。它不扫描 observation 或从最终答案补造产物；生命周期判断仍属于 RunRegistry，Workspace 保存版本仍属于文档 owner。消费方业务状态不进入 EventStore。

`projection.ts` 是不初始化 EventStore 的公开只读入口。`readConversationProjectId` 直接查询正式会话项目归属，未知或无项目会话返回 null；不从 metadata、当前导航项目或运行历史推断。插件经 `@plugin/backend/conversationProjection` 消费，用于发送前再次核对会话与文档边界，不获得事件正文或会话写入能力。`readProjectConversationTitles` 按项目批量读对话标题，只给仍属于该项目的对话；项目概览与插件（例如表格任务行显示“哪个 Agent 在哪个对话里做”）共用这一份读法，标题原样返回，显示规则由各界面决定。


## 对话命令权限

Conversation schema provider 注册对话命令权限设置、变更事实及运行档位摘要。选择与变更记录共享 SQLite 事务。根运行档位摘要随 run admission 提交，恢复描述符随运行终态释放后仍可读取摘要。变更历史通过 Desktop 权限读取接口投影，与 RuntimeEvent 和模型上下文独立。删除对话时同步清理权限事实。读档位与批量收紧的 owner 见 [Host 对话权限](../../../application/conversation-command-permissions/README.md)。
