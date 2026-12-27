# Conversation Control Use Case

本 feature 是 Linnya Conversation 外部控制动作的产品级 use case。它将会话、项目、模型、工具、命令审批、审计和 `skills` 管理请求交给对应的业务端口执行，供 CLI 等入口复用。完整能力清单和不同 Host 的公告规则见[控制桥接口](../../adapters/conversation-control-bridge/README.md#接口)。

它不拥有 HTTP、鉴权、命令行解析、数据库 SQL 或 Agent runtime。本地传输位于 [Conversation Control Bridge](../../adapters/conversation-control-bridge/README.md)。
控制协议版本由 [`CONVERSATION_CONTROL_PROTOCOL_VERSION`](../../../../../packages/schemas/src/conversation-control/protocol.ts) 定义。CLI 与 Host 必须使用相同的协议版本。

## 所有权与 ports

| port | owner 能力 |
| --- | --- |
| `ConversationControlFlowPort` | 接纳新运行、精确恢复 settled pause、提交 HITL 响应、执行终止与完成屏障 |
| `ConversationControlRunPort` | 查询 canonical run registry |
| `ConversationControlExecutionProgressPort` | 读取 Graph 已持久化的当前节点与逻辑 run 累计预算；终态 checkpoint 清理后可从生命周期 telemetry 读取最近一次 execution 步数 |
| `projects`（`ProjectLifecyclePort` 的 list/get/create/update/deleteEmpty 子集） | 查询、修改与空项目删除；不含完整删除、默认项目初始化和数据库连接 |
| `ConversationControlModelCatalogPort` | 查询安全模型投影，并按统一运行可用性规则校验显式 Chat/图片模型 |
| `ConversationControlHistoryPort` | 会话列表、消息窗口、指定 run 最终回答、会话 Agent 选择 |
| `ConversationControlToolCatalogPort` | 读取当前获准 CLI 工具的正式描述和 schema，复用工具的参数校验 |
| `SkillManagementPort` | 将 `skills` 请求交给 [Skills](../../../../features/skills/README.md) 处理 |
| `CommandApprovalControlPort` | 从唯一Commands owner读取审批投影、按精确身份提交单次回复 |
| `AuditControlPort` | 查询/修改当前源码实例默认档位；生产身份拒绝 |
| `ExecutionAuditExportUseCase` | 关联 RunRegistry、EventStore、Command Audit 与 Telemetry 的安全只读执行摘要 |

use case 只依赖这些窄接口，不导入 Express、Electron route 或 SQLite 实现。跨 domain 的具体组合在 `adapters/conversation-control-bridge/orchestration/createLinnyaConversationControlUseCase.ts` 完成。

## 关键语义

- `models` 返回已经物化的 Chat 与图片生成模型；`model_config_id` 是 `send --model / --image-model` 接受的精确身份。输出不含 route、credential reference 或 secret，并分别保留用户图片与工具结果图片能力。
- `send` 先用与 `models` 相同的规则校验显式 Chat/图片模型，再拒绝已有 active foreground root run、保存显式 Agent 选择并进入正式 Flow admission；不存在、用途错误、缺 route 或缺凭据必须在任何持久化或 Flow side effect 前失败。没有指定模型、且一个聊天模型都没配置时，同样在这里以 `capability_unavailable` 拒绝，并说明可以改用 `tools call` 或让用户去设置里添加模型。
- `image_generation_model_id` 是单次请求覆盖项，只映射到现有 Flow request，不拥有或修改 Renderer 的全局图片模型偏好。
- `send` 的 success receipt 必须包含 durable committed user message identity 和 Host 接纳的 `turn_id / run_id / execution_id`。回执不代表运行完成。
- `send.research_scope` 是新版研究工程入口的显式问题/读者/模式/材料范围，仅与显式 `research_v1` 选择一起接纳。控制面将其投影为 `ConversationOptions.research_scope`，不生成 `host_tool_call`。研究 Agent 首次接纳后将其保存为 descriptor 请求的 `researchScope`，主模型与受控子任务读取同一范围。完整原消息继续走用户消息通道；范围与未绑定上下文由 Research 接纳边界校验，普通 Default 请求不受影响。
- `send / respond / tools call` 共用历史项目解析：已有会话省略项目时继承持久化绑定，显式项目必须与绑定一致，不存在的会话拒绝。无项目会话可继续聊天/审批，但不能调用 Workspace 工具；CLI 不负责迁移会话项目。CLI 的 `send` 入口另行要求显式非空项目，因而不会创建或续写无项目会话；这不改变 Host 对其他客户端的继承合同。解析出的项目同时进入 Flow 的 project identity 与 project metadata。
- `respond` 只接纳当前 `awaiting_user` 的 exact `interaction_id`，继续同一个 `run_id`，并产生新的 `execution_id`；恢复时必须从 run 的 `agentSpecId` 还原原 Agent 路由，不能回退到 default。
- 总览的问卷回答由内部 `QuestionnaireReply` 接入同一条 [`respond`](./orchestration/respondToInteraction.ts) 链路，额外核对打开问卷时的运行身份。Host 从持久交互读取表单、恢复令牌和断点版本，按题目校验答案或跳过权限，再用 `compileAnswersToText` 生成与对话相同的工具结果。外部 CLI 的 `respond` 协议和结果格式保持不变。
- `resume` 只接纳 exact foreground root 的 settled `paused` 快照，并要求 `expected_run_id / expected_execution_id / expected_updated_at` 全部匹配。它调用 Flow 唯一的 `continueRun` 主链，复用原 descriptor、checkpoint、`run_id` 和 `turn_id`，只轮换 `execution_id`；不创建 `user_input`、不消费 interaction，也不重新解析项目、Agent 或模型。
- use case 的 fence 预检查只提供清楚错误；RunSupervisor 控制锁下的持久 transition 才是最终并发裁决。Graph 的 tool receipt/reconcile 仍是副作用恢复 owner，`tool_reconciliation_required` 不能被 CLI 或 bridge 绕过。
- CLI use case 只投影响应事实，不拥有 Agent 提示语。`approved` 的模型可见语义由 Flow Host 在创建 committed `tool_output` 时统一补足，因此 Renderer 与 CLI 必须得到相同的恢复行为。
- `stop` 是唯一主动中断动作。它调用 Flow 的取消完成屏障，并重新读取 registry 验证 terminal settlement；不公开主动暂停。
- `stop --run` 以 exact foreground root run 为幂等目标，已终态仍交给 Flow 确认收尾；不能在控制面用 active-only 检查截断重查，也不能改停新 run。省略 run 时必须唯一选择活跃 root。
- 已有会话省略 `selected_agent_id` 时，通过 History port 读取保存的 Agent，显式选择才写回；新会话保持正式默认解析。不能依赖 Renderer 当前选择或在 CLI 硬编码 Slides。
- `paused` 是可继续的正式状态，投影 settled 与原因，不能伪装成 `awaiting_user`。已收口暂停既允许新 Send 经 Flow 原子替代，也允许 CLI `resume` 精确恢复原 run；两者是不同命令和不同事实语义。仅预检查成功不代表接纳，CLI 不提供主动 pause。
- `status` 以 RunRegistry 作为生命周期 owner；`run_iterations_used`（以及兼容字段 `iterations_used`）表示同一逻辑 run 跨 execution 的累计步数。仅在 `running` 时，用不早于本次 activation 的 Graph 持久执行快照更新这两个累计字段与当前节点。checkpoint 没有本次 attempt 步数，`execution_steps_used` 缺省，不用累计量或零冒认。非运行期有生命周期观测才补充 attempt 计数，不把 best-effort telemetry 当作恢复预算。`awaiting_user` 时仍从 durable message window 读取 pending interaction，恢复前的旧 checkpoint 不能覆盖新 execution。
- `messages` 使用会话级 read-model 游标，不支持 run 过滤，以保持 `has_more` 和游标语义一致。
- `result --run` 先选择 exact terminal root run，再读取归属于该 run 的 durable `final_answer`。完成终态与 read-model 投影可能短暂不同步，此时显式返回 `projection_preparing`。
- `audit` 只委托通用执行审计摘要 use case；RunRegistry 是生命周期 owner，EventStore
  提供完整 durable tool decision/output，Command Audit 提供 Shell 进程终态，Telemetry
  仅按 `best_effort` 聚合 LLM、tool、context compaction 与 run terminal 观测。输出不含
  prompt、摘要正文、工具参数、工具输出或原始错误正文。
  `llm_responses` 只读展示 root/child 已留存的 Provider attempt 结果与安全失败分类，
  同时标注缺失和容量限制；不把历史观测冒认为当前 pause cause 或新的恢复许可。
  `workspace_documents` 另行报告成功保存中的文档诊断严重度计数与截断数；不把它混入
  tool failure，不输出诊断 code/message/target，也不从零 error 推断编译通过。
- `tools` 默认开放五个 Workspace 工具：`list_files / read_file / grep / write_file / edit_file`，以及 `tool_output_read`。`web_access` 临时开放或关闭 `web_search / web_read / image_search`；状态归当前 use case 实例，Host 重启重置为关闭，不进入用户设置。`list / describe` 读取真实 Tool registry schema；`call` 必须绑定项目或已有 Conversation，并复用正式 Flow admission 与 ToolNode 执行。
- `tools call` 留在对话里的那条用户消息由 `functions/formatCliToolCallMessage.ts` 生成：工具写工具名；终端直接运行的命令写命令与子命令（例如 `linnya slides export`），短名规则与工具卡标题共用 `@app/schemas` 的 `formatLinnyaCommandName`。这里只按展示合同读参数，不改写、不参与准入。
- `commands` 在终端里直接运行一行 `linnya` 命令（`history`、`schedules`、`base` 等内建与插件命令），请求只带 `argv`。回答有三种：`finished` 是没有开始运行就有结果（帮助、写错的参数、不能从外面运行的命令），不需要项目，也不留对话；`input_files_required` 列出命令要读的本机文件，终端读出内容带上 `input_files` 再发一次；`accepted` 是已经登记一次 `linnya_command` 工具运行，会话选择、准入和发件人规则与 `tools call` 相同。执行规则见[外部终端运行 linnya 命令](../linnya-command/README.md)。
- 只有 `commands` 的回执带 `conversation_directory`。该路径由会话目录准入端口解析，只回给命令行调用方，不进入工具结果、事件或界面。CLI 用它找出命令输出里实际存在的产物，在 stderr 写出本机路径。
- `linnya_command` 请求 `needs confirm` 时保持本次工具调用的 HTTP 连接到运行结束。客户端超时或断开时按本次接纳的运行编号停止，撤下未确认的清单。其他工具仍在接纳后返回，工具执行不依赖轮询连接。
- `tools call` 先使用工具 registry 的同一个 `validateArguments` 做命令准入。非法 locator、双身份等返回 `invalid_request`（CLI 退出 2），不创建运行。ToolNode 继续拥有所有调用方的执行前 admission，CLI 不复制 locator 或工具参数规则。
- 只给项目时，[会话选择规则](./functions/cliToolSession.ts)从该项目会话列表的前 50 条（含置顶会话）中选取同一执行者创建、标记为 `origin: linnya_cli`、距上次活动不超过 30 分钟的最近一段。只有该会话能接纳前台运行时才续用，响应的 `conversation_reused` 为 `true`。没有候选、最近一段正忙或指定 `new_session: true` 时都新建，不排队，也不改用更早的会话。选中时还空闲、提交时已被同时到达的另一次调用占住，也算正忙。明确指定的会话正忙时返回可重试的 `conversation_busy`。新会话在前端可见，运行前由事件库一次写入身份行、标题 `<调用方名称> · YYYY-MM-DD HH:mm`（调用方没报名称时是 `Linnya CLI`）与入口标记。显式指定 `conversation_id` 时不做自动选择，不能同时要求新建。
- **CLI 会话属于谁。** 创建者是会话里最早一次根运行登记的外部发件人（运行元数据 `externalSender`，见下条），与标题里的调用方名称一致；不另存一份，免得两处不一致。“同一执行者”看自报名称是否相同，都没报名称也算同一个，报了和没报的不混用。之后有人用 `conversation_id` 显式接着这段会话调用，不改变它属于谁。建好会话后运行没能启动、没有运行记录的会话说不清是谁的，谁都不续用。候选是该项目 30 分钟内活动过的 CLI 会话，通常只有几段，逐段读运行记录。
- **`send` 新建会话的标题。** 不带 `conversation_id` 的 `send` 每次新建一段会话，运行前写入标题：消息第一行的前 40 个字。外部发起的运行不经过界面的自动起标题，不写就一直是数据库默认的 `New Chat`。标题不带调用方名称（侧栏窄，名称在前会挤掉内容；发件人已标在消息上），也不写入口标记：带了入口标记就会被只给项目的工具调用续用，把零散调用记进交给 Linnya Agent 的对话。`send` 不自动续用旧会话，接着发要带 `conversation_id`。
- **发件人。** `send` 与 `tools call` 接纳时在这条 `user_input` 事件的 metadata 里记下 `sender: { entry: 'linnya_cli', name? }`（`functions/externalSender.ts`）：`entry` 是 Host 确认的入口，`name` 是请求里的 `executor_name`，调用方自报、可缺省。它沿三条路走：UI 投影把它放进用户消息 payload，界面在气泡上方标出“来自 X · CLI”；对话流程登记运行时写入运行元数据 `externalSender`；[操作记录](../../../../domains/action-ledger/README.md#执行者与作者)登记改动时从根运行读出名称存下。名称用于显示和工具会话分组，命令审批、工具准入、项目作用域等权限判断都不读它。`respond`、`approval-reply`、`stop` 不带名称。冒用别人的名称可能续用到那段会话，准入与审批仍按会话和运行判断。
- **等人时叫到人。** 外部入口发起的运行停下来等用户批准或回答时，由 [`conversation-attention`](../conversation-attention/README.md) 按 `external` 来源（带调用方自报发件人）通知用户一次。`status --watch` 因命令审批返回而当前只有用户能批准时，CLI 以 `approval_requires_user`（退出码 9）结束。
- 只给 Conversation 时从历史 owner 解析项目；同时提供时必须一致。Workspace locator 本身不携带项目身份，禁止按当前前端页面或文件存在性猜测作用域。
- Host 工具请求使用 `yield_after_batch`：完整工具批次结算后结束 run，不调用 LLM。工具 decision/output、权限、审计、pending revision 与 UI projection 仍走普通工具链，不能在本 feature 复制工具执行逻辑。
- `tools call` 无需配置聊天模型。`read_file` 同样接纳 `conversation:` 和 `file:`，即使结果可能包含图片。会话目录边界、系统权限与内容限制见[文件读取规则](../file-read/README.md)。
- 这类 run 没有模型，结果交给外部调用方，由调用方自己决定看不看图：Host 的 `toolResultImagePolicy` 对这次调用（`authorizedHostToolCall.resultReceiver='host_caller'`）一律允许附带图片，例如 `read_file` 读图片或 PDF `page_image`。CLI 拿到带附件的工具消息后，逐个用 `tools read_attachment` 读取原件：只认该会话最近 200 条消息里这条工具消息已登记的附件，经受管图片账本复核并核对字节数与 SHA-256，再把文件写到系统临时目录 `linnya-cli/attachments/<conversation_id>/<sha256>.<ext>`（仅当前用户可读），输出 `attachment_files` 给出路径与尺寸。
- Web 开关在提交 Flow 前检查。新建工具会话时先预检，落盘后再核对工具可用性。若期间关闭 Web，已写入的会话保留，联网调用不提交 Flow，后续调用也不会自动续用这段没有运行记录的会话。已接纳的 run 继续执行，普通 Agent 不受此开关影响。CLI 拒绝 `deep_search=true`，保证此入口不隐式启动模型子运行；外部 Agent 自行编排普通搜索与阅读。
- `tool_output_read` 始终可发现且必须显式指定原会话。Web 关闭时，在工具参数通过准入后、提交 Flow 前，向 [ToolOutputStore](../../../../tools/tool_output/README.md) 查询归档来源。只允许原会话、当前根工具实例中验证通过的 `read_file`，其他工具、清单缺失或校验失败都以 `capability_unavailable` 拒绝。Web 开启时沿用正式 reader 的归属校验。调用方不能指定来源或实例。

### 命令审批

`command_approvals`的list要求明确conversation/run，返回该run及后代的真实pending；reply要求请求实际`agent_run_id`、request ID和明确choice。审批owner同步校验作用域和允许选项，并与Renderer/TTY竞争唯一接纳点。`accepted`只确认回复被接纳，授权持久化与进程终态须继续观察原运行；不创建新Flow、user message或execution。

`status.run.command_approvals` 为必填数组，按根运行子树筛选。等待命令审批时保留实际运行状态，不转为 HITL。没有待审批请求时返回空数组，端点不可用时明确报错。`processing` 表示回复正在处理。

**默认只有用户能批准。** 外部调用方默认只能查看和拒绝。“允许一次”“本对话内允许”由用户在桌面端审批卡或无界面运行时的终端提示里给出。本用例在把回复交给审批 owner 之前，按 `functions/externalCommandApproval.ts` 判断能否代批。

- 能否代批来自 `externalCommandApproval` 端口，每次现读。两个来源任一放开即可：命令权限设置里的 `external_command_approval`（用户在桌面端改，立即生效），或宿主启动帧里的 `host_capabilities.external_command_approval`（只有源码版 `runtime start --allow-external-approval` 为真）。控制入口没有改这两项的命令。
- 不能代批时，`list` 仍照实返回待处理请求与其可选项，另加 `external_approval: { permitted: false, message }`；提交“允许”抛 `approval_requires_user`，`message` 相同。说明是写给外部 Agent 转告用户的：为什么不能、请用户去哪里批或怎么放开，桌面端与无界面运行时各有一版。
- 被拒的“允许”不结算请求，它仍在待处理里等人；不能把这次拒绝当成用户拒绝。
- `deny` 永远接受，可带 `deny_reason`（最多 500 字符）。理由随回复进入被拒命令交还给 Agent 的结果，不进结算与审计。
- 这是防误操作的默认值，不是同一系统用户下的安全边界：设置文件可被同用户进程改写，下次启动生效。

## 并发与已知边界

Flow admission 和 run registry 是并发控制的最终 owner。use case 的 busy precheck 用于给调用方更清楚的产品错误，不能替代 owner admission。

当前显式 Agent 选择写入发生在 Flow admission 前。极少数跨入口竞争中，如果 precheck 后另一个 foreground run 先被接纳，失败请求仍可能已经更新会话的后续 Agent 偏好，但不会创建第二条 active foreground 主链。若未来要求“选择偏好与运行接纳完全原子”，应由 Conversation admission owner 提供同事务 port，不能在本 use case 增加补偿式回滚。

## 测试

```bash
pnpm exec vitest run \
  src/app-hosts/linnya/application/conversation-control/__tests__/conversationControlUseCase.integration.test.ts
```

集成测试使用窄 ports 穿过真实 use case，覆盖 durable acceptance、active-run 冲突、settled pause 的 exact fence、`awaiting_user` exact interaction resume、stop terminal settlement、exact-run result、安全 audit 投影，以及 Workspace 工具的 allowlist、项目作用域与 Host 请求。Flow continuation 集成测试还覆盖 CLI detached 接纳后未知副作用仍停在 `tool_reconciliation_required` 且不重放工具。执行摘要自身的父子 run scope、token 可信度和工具失败聚合由 `application/execution-audit-export/__tests__/` 覆盖；字段严格性由 `packages/schemas/src/conversation-control/conversation-control.test.ts` 负责。

CLI 使用方法和端到端测试分层见 `apps/linnya-cli/README.md`。

`projects` 的 `list / get / create / update / delete` 委托 `domains/projects` 公开生命周期端口，
不复制项目规则或读取 SQL。列表返回 `project_id / name`；`get / create / update` 返回安全项目详情，
不包含软删除字段和物理路径。重名与不存在分别投影为 `project_name_conflict / project_not_found`，
HTTP 状态为 409 / 404，CLI 均退出 6。`send` 与 `tools call` 只给项目、要新建对话时先查项目，不存在同样返回 `project_not_found`，不留下对话。Project owner 提交后发布变更通知，创建和修改只刷新项目列表，不切换导航。
`delete` 要求 `confirm=true`，只委托 `deleteEmpty`；非空为 `project_not_empty`，受保护或数据库限制为 `project_delete_blocked`（HTTP 409 / CLI 6）。
非空或持久化规则阻止删除时，由此应用层提示用户在 Linnya 前端手动删除；不得引导 Agent 自动清空内容后重试。默认项目始终禁止删除，不提示换入口绕过。
成功只返回删除的 `project_id`，通知当前 Desktop 退出失效项目。系统角色设置、完整删除和 Workspace 管理不开放。

源码实例的握手响应包含源码目录、分支与当前审计档位。源码 CLI 在命令前核对目录。`audit_level` 查询或修改所连源码实例的新 run 默认档位，`off` 保留读取和切档能力，生产 Host 拒绝。
