# Interactive Run

该 feature 拥有 conversation 前台 Agent run 的控制状态，以及 `wait_user` 的一次性恢复身份。

暂停与审批是不同控制操作。空草稿运行中显示暂停，已收口的暂停显示恢复；有可发送内容时沿用
正常发送，新消息接纳失败仍保留原暂停运行。继续只传 run / execution / updated-at 身份，不写
用户消息。SSE 断开只释放订阅；状态查询必须能立即返回仍在执行的 run，不能等待它最终完成。
暂停 SSE 是提示，正式继续凭证由精确 settlement 查询读取。异步查询只允许收敛发起它的 reader
代次；旧 reader 收尾或迟到查询不得覆盖新的发送、继续或取消状态。

模型自动重试、持久继续、交互响应和真正终止的跨链路规则见 [Conversation 执行恢复规范](../../../../../../docs/conversation-platform/13-retry-and-resumption.md)。本 feature 只持有前端控制投影，不决定 Provider 重试资格。

新消息先收到 `user_input_committed`，随后由 Host session 的 `run_status=pending` 交付控制身份。无消息继续和回答交互在原 run 激活后收到 `run_status=running` 与新的 executionId。空草稿在本次 runId 和 executionId 齐备时即可暂停，无需等待模型输出。断线后从精确结算或 active-run 查询接回同一组身份。

发送刚开始时仍能编辑或重新生成历史消息。取消会保留当前连接并等待本次发送的身份，再请求 Host 取消，收尾成功后才允许替换。接纳失败、恢复旧暂停或请求已更换时，放弃这次替换，不把本地断流记作已取消。

写入对话的编辑器批注、表格 AI 填写、插件发起的子运行和历史隔离运行也在这里登记和取消，与正文同一条路；规则见 [Conversation 生命周期 §6](../../../../../../docs/conversation-platform/08-lifecycle.md)。

- 这些入口持有的是“自己发起的那一次”，用 `cancelInteractiveRunStartedBy(conversationId, controller)` 取消：那一次已结束，或对话已换成后来的运行时，什么都不做。
- 同一运行被两处同时取消（输入区停止与发起方停止，或停止后随即换新一次）时只发一条取消命令，后来者一起等同一次收口；取消失败后可以重试。
- 终态事件可能比取消命令的响应先到，对话随即开始下一次运行。响应到达时若连接代次已变，不论成功还是失败，都不再断开或改写当前运行，也不留下取消失败的提示。

- 状态按 `conversationId` 分区。发送、编辑重发与重新生成在异步准备前捕获会话，直接把该编号交给 `beginStart` 和请求。切换对话只改变读取对象，不重新指定控制器归属，也不销毁后台 run。
- `awaiting_user` 是非终态，交互须在原表单提交；SSE transport 结束不会把它改成 completed。输入框此时仍可输入，发出的是插话，不代替回答。
- 运行中插话由相邻的 [run-steering](../run-steering/README.md) 持有：它读取这里的 run 快照决定何时插话、何时取回，不写本 feature 的控制状态。
- 只有同 conversation/run/execution 的 `run_status` 可以更新业务状态；`context_usage_snapshot` 与
  `run_execution_metrics` 只修订消息 read model，`transport_end` 只释放同 execution controller。
- HITL 交互响应必须提交同一组 `runId + interactionId + toolCallId + checkpointRevision + resumeToken`；普通 paused 继续使用原 run / execution / updated-at 身份，不要求交互凭证。
- 这组身份只服务 response command 与 Host admission。消息中的 active interaction 可以保存恢复凭证；terminal interaction 只保存 `status / submittedAt / response`，不得复制 run、checkpoint 或 resume 身份。
- host 先原子认领 interaction；输入事实落盘成功后才激活原 run。落盘前失败会释放认领，用户可重试；重复提交和身份不匹配会被拒绝。
- `auxiliary/visibility=none` 事件不进入该状态机，辅助运行不拥有正文控制面。自动标题使用一次性调用，不创建运行。
- transport 投影因 auxiliary/none 被拒绝时，请求调用方仍必须收到收尾通知；“是否投影消息”与“当前 reader 是否结束”是两个独立职责。
- transport failure 必须先完成 reader teardown 和 controller 释放，再按捕获的 `conversationId + runId` 请求 Host settlement；仍 running/pending 时立即返回，已进入结算才等待 exact execution completion barrier。active/paused/awaiting-user/new execution/terminal/null 分支只收敛本 feature 的 control snapshot，不补造 RuntimeEvent。
- 暂停/停止命令在途时，排队的 thought/tool 进度和 running 提示不能撤销控制意图；正式结算或请求失败对账才释放该状态。
- busy 只负责占用与重复启动约束。动画和状态文案统一由 [执行活动展示](../../shared/execution-presentation/README.md) 派生，awaiting_user、pausing、paused、reconnecting、cancelling 均不代表正在生成。内部细分状态不直接展示，用户只看到暂停、进行中、AI 输出结束；输入框只保留暂停、恢复、发送。
- store 只同步持有快照；网络请求和多步骤恢复流程放在 orchestration。
- durable `error / llm_retry` 统一作为消息列表里的 `execution_notice` 展示与重放，规则见 [05 §3.4](../../../../../../docs/conversation-platform/05-live-projection.md#34-运行错误与重试是持久时间线通知)，不再要求第二份错误横幅。CLI 等外部入口产生的 durable 错误也通过同一历史投影展示。
- 控制 snapshot 仍可保存本次请求失败和状态查询错误，用于命令对账与身份隔离；它不替代持久错误通知。控制态刷新不得误清同 execution 已接纳的错误，旧 execution 的迟到错误不得污染新的发送/继续；清除控制错误不删除历史通知或 terminal run 身份。

消息投影与 run 控制状态是两类事实：问卷卡属于消息 read model，是否仍可提交以这里的 pending interaction 为准。

修改本 feature 的恢复协议时，业务测试必须经过真实 SQLite UI 投影，并同时验证 active 卡、terminal committed fact、当前 SSE 和重载窗口。MemoryEventStore 只适合控制并发测试，不能替代 durable read-model 门禁。

网络命令失败必须调用 active-run query 对账。查询到原 run 时恢复其权威状态并保留错误提示；服务端确认无 active run 时才进入 failed。禁止把 `submitting/cancelling` 当成无需收尾的本地临时态。

已经获得 run identity 的 transport failure 使用精确
`GET /conversations/:conversationId/runs/:runId/settlement`；新消息尚未接纳时才查询当前 active run，
以恢复可能被保留的旧暂停运行。服务端确认 `null` 才进入 failed；查询失败进入 reconnecting，
无 reader 时按会话顺序观察，恢复连接后收敛真实状态，不把网络错误当作逻辑运行失败。
原 interaction 仍 awaiting-user 时恢复同一组正式 pending 凭证，允许用户重试。

cancel 的成功响应不是固定 `cancelled`：Host 会返回 `cancelled` 或
`already_terminal + completed/failed/cancelled`。Renderer 必须按 `terminal_status` 收敛控制态，
中止旧 reader，再重读 durable window 与已展开 subrun trace。自然完成恰好赢过用户点击属于
正常竞争，不得再发 active-run 查询，也不得伪造成 HTTP 409 或本地 cancelled。

历史进入由 CLI 等其它入口启动的在途 run 时，本 surface 没有 SSE reader。现有 detached observer 每 2 秒先查询控制态，再条件刷新当前 durable window；不建立第二条执行流，不伪造 SSE。窗口接纳新正式 revision 后才失效 lazy trace cache，已展开的 trace 自动重读。

对话已经打开且本窗口没有在途运行（没运行过、已终态或已收口暂停）时，CLI `send`、`tools call` 等入口仍可能写入新运行。observer 此时每 2 秒只按 durable revision 刷新当前窗口；窗口确有新内容才查询 active run，查到在途运行就接入控制快照，之后走上面的运行观察。`tools call` 这类瞬间结束的运行只表现为窗口刷新。在本窗口新建的对话只有实时消息、还没读过历史窗口，没有 revision 可比：第一次空闲检查读一次窗口尾部并接纳（不进入加载态），之后照常按 revision 检查；否则主控被叫醒、决策答复送达这类由 Host 发起的运行不会出现在正打开的对话里。空闲观察失败不改控制状态，下次重试。

空闲观察的代价：每个可见的对话表面每 2 秒一次 `GET /api/v1/conversation/:id/ui-messages/refresh`（`features/conversation/history/history.router.ts`）。Host 经 `HistoryService.readUiMessagesRefresh` 进入 `sqliteUiMessagesReader.readWindowRefresh`：在一个读事务里按主键读 `conversation_ui_projection_state` 的一行，revision 与 `known_revision` 相同就返回 `unchanged`，不读消息行；revision 变了才读窗口并多发一次 active run 查询。窗口不可见（`document.visibilityState === 'hidden'`）时不做空闲检查，在途运行的观察照常；重新可见时立即观察一次，隐藏期间外部写入的内容在用户回来时出现。

运行终态经过 exact-run settlement 的持久化屏障；先完成可见窗口同步，再收敛控制状态，revision 未变也必须清除 busy。窗口读取失败保持 reconnecting，下次继续观察；projection preparing 保留原窗口并继续观察。导航、分页、编辑和新 transport 会使迟到刷新失效。

无 reader 时接纳窗口会绑定本 feature 的技术 `transportGeneration`。每次发送、提交或继续取得新 transport 时递增代次，结束时不回退；selector 仅在同代次且无 reader 时让同身份 durable 工具行接管 lifecycle/presentation，并保留 live trace。新 reader 再次断线、尚未刷新前，旧交接标记不能压过新 live。该标记不改变 run status，也不清除 live thought/answer 或未落盘消息。

同 domain 的执行展示和 Conversation store 只从 `store/interactiveRunStore.ts`、`functions/interactiveRunTransitions.ts` 读状态与转换规则。聚合 `index.ts` 还导出网络命令，store 经它读状态会绕回自己，形成循环依赖。
