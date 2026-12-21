# Conversation attention（需要用户处理时的系统通知）

任意对话停下来等用户批准命令、等用户回答提问，或停下后仍有归用户处理的待答决策卡时，如果用户当前没有在聚焦窗口中看着这段对话，本模块通知用户一次。

只管“叫一声”。运行状态事实仍来自 [`conversation-activity`](../conversation-activity/README.md)，待批准命令来自 Commands 唯一审批 owner，待回答交互来自运行元数据，派活关系来自 [`conversation-delegation`](../conversation-delegation/definitions/conversationDelegation.ts)，归用户处理的决策卡来自 [`conversation-decisions`](../conversation-decisions/README.md)；侧栏“待审批 / 待回答”标记与总览“需要你”计数各自保持独立，关掉通知或投递失败都不影响它们。

## 规则

- **适用范围**：所有对话，不再限于外部入口。来源如实区分四种：`user`（本人）、`external`（外部入口，附调用方自报发件人）、`delegated`（被派单启动的运行）、`scheduled`（定时任务启动的运行）。只有外部来源带自报名称，其余来源不编造发件人；用户后来在被派或定时对话里自己追问发起的新运行归为 `user`。
- **何时触发**：
  - 等批准命令或等回答提问：开始等待时通知一次。
  - 决策卡：仅限 `status === 'open'` 且 `responsible === 'user'`，并且该对话已停下（`idle`、`interrupted`、`awaiting_approval`、`awaiting_answer`；审批不可读时仍按 `run_status === awaiting_user` 识别等回答的运行，其他 `unavailable` 和 `running` 不发）。等主控处理的卡不发；主控转交或主控不可用改归用户后，按同一规则再判断。
- **去重与合并**：
  - 同一件事只发一次：命令审批按 `approval_request_id`、提问交互按 `run_id + interaction_id`、决策卡按 `card.id` 去重（缺少细分编号时回退到当次等待段键）。状态反复变化、审批与提问并存切换、或后续新运行再次停下时，已处理过的同一件事都不重发。
  - 同一次停下新出现的多件事（例如多条审批、审批加提问、或停下时同时有提问和决策卡）在 50 ms 检查窗口内合并成一条通知，携带主类别与合并计数。
- **用户可见性**：由 Renderer 通过 `conversation-attention:visibility-report` 如实上报窗口焦点与当前实际可见的对话（覆盖整页切换、编辑器模式下对话栏收起、失焦、最小化与多窗口）。任意已聚焦窗口正在显示该对话时不发通知；主控转交的卡同时显示在主控对话里，看着主控对话也不发；窗口在前台但用户看着别处时，由 Main 转成可点击的应用内提示；窗口不在前台时发系统通知。Renderer 会话导航、崩溃或关闭时由 `sessionSignal` 自动移除其可见性记录。
- **开关边界**：`conversation_attention.json` 保存总开关（默认开启），管对话等待、决策卡和一并确认清单的通知，不影响定时任务自己的完成、失败、暂停与补跑通知。
- **一并确认**由 [Workbench](../workbench/README.md#一并确认) 创建清单时投递一次，复用上述开关和 Desktop 投递端口。清单可能来自终端、跨越多个项目，没有单个对话身份。仅 Desktop RPC 增加 `workbench_batch` 和件数，窗口在前台时不提醒，后台点击通知只拉起窗口。界面按工作台失效信号重读。
- **定时任务去重**：定时运行实时等批准时由本模块以 `scheduled` 来源通知，[`scheduled-tasks`](../scheduled-tasks/README.md) 不再重复发送实时 `awaiting_approval` 通知；定时任务自己的 `completed`、`failed`、`auto_paused`、`catch_up` 与重启导致原审批失效时的 `interrupted: true` 提醒照旧。
- **重启恢复与防重播**：
  - 核实启动恢复（`bootstrapAgentRuntimeSingletons` + Linnkit `recoverOnBoot`）的实际行为：命令审批只存在于内存，重启后不存在；但具备持久 `RunDescriptor` 的 `awaiting_user` 运行会在重启后保持 `awaiting_user` 并重建控制 handle（提交与 lifecycle 间崩溃的窗口也会由 `restoreCheckpointInteraction` 补回 `awaiting_user`），且已落库的待答决策卡同样跨重启保留。
  - 做法与理由：`connectConversationAttention` 在路由开放前先做一次启动基线采样（`ready`），把重启后已经处于等待中的旧交互与已停下对话里的旧用户卡记入已处理集合而不发通知。理由：不新增 SQLite 去重表与清理生命周期，同时覆盖“重启前已通知过”“重启前用户看着而抑制”“关闭开关期间产生”的旧等待，防止重启后刷屏；用户仍可从侧栏标记和总览看到全部待办。基线之后新产生的等待、新卡或刚改归用户的卡照常通知。
  - 采样时审批端点可能尚未开放。待回答交互仍按运行元数据读取，同一次停下的待答卡也记入基线。通知只读待办摘要，不检查图片或文档。
  - 去重记录没有跨进程持久化。若卡在启动采样时已撤回，之后因截断历史恢复待答，当前进程可能再次提醒。
- **失败不阻塞**：通知投递失败只记日志，不影响运行，也不在后续无关信号上重试；侧栏与总览标记仍然在。
- **正文安全**：通知 DTO 与文案不携带命令原文或完整材料，一句话说清哪个项目的什么事在等；决策卡点击携带 `decision_card_id`，打开所在对话并定位到那张卡。

## 文件

- `definitions/conversationAttention.ts`：窄端口（运行状态、待批审批号、挂起交互号、外部发件人、定时运行判定、派活读口、决策卡读口、对话与项目元数据、设置、可见性、投递）。
- `functions/selectAttentionTriggers.ts`：停下判定、等待项收集、稳定身份去重、同次停下合并、四种来源判定与通知构造，全部为纯函数。
- `orchestration/createConversationAttentionVisibilityTracker.ts`：按渲染会话跟踪窗口焦点与可见对话。
- `orchestration/connectConversationAttention.ts`：启动基线、信号合并、串行检查、开关/可见性过滤与投递。
- `__tests__/conversationAttention.integration.test.ts`：真实 SQLite、运行登记、审批 owner 与重启恢复上的业务集成测试。

提醒事件、设置与可见性上报的 schema 见 `@app/schemas/conversation-attention`；持久化设置与 SQLite 事实读口见 `adapters/conversation-attention/`；Main 侧投递与文案见 `src/electron-main/desktop-capabilities/conversation-attention-notification/` 与共用的 `desktop-notice/`。
