# Workbench（跨项目总览）

把各 owner 已有的事实合成跨项目汇总和工作记录。`GET /api/v1/workbench/summary` 提供当前汇总，`GET /api/v1/workbench/activity` 和 `/activity/totals` 提供逐段清单与时间格汇总，`/handled` 列出用户处理过的事。这些读取都不改动事实。这里保存项目状态与进展文档的指定关系，审核和回答交回各自的业务入口。

合同是 [`@app/schemas/workbench`](../../../../../packages/schemas/src/workbench.ts)，入口是 `orchestration/` 下的 `readWorkbenchSummary.ts`、`readWorkbenchActivity.ts` 和 `readWorkbenchHandled.ts`，HTTP 在 [`features/workbench`](../../../../features/workbench/workbenchRouter.ts)，界面在 [Renderer workbench](../../../../../apps/renderer/domains/workbench/README.md)。

## 来源

| 内容 | 事实 owner | 说明 |
| --- | --- | --- |
| 正在跑的运行、异常 | [conversation-activity](../conversation-activity/README.md) 的同一套端口与分类 | 不另判“算不算在跑”。子任务挂在父运行下面 |
| 正在做哪一步 | 运行断点里登记为正在执行的工具调用 | 只取一个，没有就不显示，不拿做完的顶替 |
| 提问、审批 | [conversation-control](../conversation-control/) 的 `readPendingInteraction` 与审批控制 | 一段对话同时有两样时各算一条 |
| 决策卡 | [`conversation-decisions`](../conversation-decisions/README.md) 的 `listAwaitingUser` | 只给归用户处理、仍待答的摘要，汇总和角标不读材料文件 |
| 任务统计与待办 | 插件的 `projectWorkItems` 贡献 | 规则归插件，见下文 |
| 已答复的问卷与确认 | [EventStore](../../adapters/persistence/event-store/README.md) 的 `readInteractionReplies` | 同一运行和工具调用的原始表单与交互答复 |
| 已答复的决策卡 | [决策卡存储](../../adapters/persistence/conversation-decisions/README.md) 的 `readUserDecisionAnswers` | 按原卡答复人筛选，从提案取选项名称 |
| 已处理的任务 | 启用的任务插件的 `readHandled` | 插件核对署名和当前可打开性 |
| 最近产出 | [行动账本](../../../../domains/action-ledger/README.md) 的 `readRecentProjectOutputs` 与 `countRecentProjectOutputs` | 只算非用户的新建与更新，每个项目展示最多三份。新建记录须属于同一项目和文档 |
| 定时任务被系统停用 | [scheduled-tasks](../scheduled-tasks/README.md) | 用户自己停的和一次性跑完的不算 |
| 谁派出的 | [`conversation-delegation`](../conversation-delegation/README.md) 的 `ConversationDelegationReader` | 按对话查 |

汇总的来源互相隔离。一个读不到只把它的名字写进 `unavailable`，其余照常给。项目列表读不到时整体失败。运行读不到时，提问和审批也标为未读取，因为它们挂在运行上。产出没有自己的来源名，读不到时记为 `progress`。派活关系读不到记为 `runs`。

任务插件没启用或没安装时，它的贡献不在场。插件在清单的 `ownedFileTypes[].workItems` 声明哪种文件带项目任务，宿主据此找出有这种文件的项目，`tasks` 给 `plugin_off`、插件名和是否已安装，总览和命令行都说明任务未计入。没有这种文件的项目是 `no_table`，不提示。读取失败才是 `unavailable`，并写进 `unavailable` 列表。多个插件贡献时按项目累加，部分读取失败仍列出成功来源的数字和待办，并把 `tasks` 写进 `unavailable` 表示结果不完整。项目状态、进展正文、最近产出和产出份数也分别读取，任一失败都标记 `progress`。此时不能把空值或零份理解为确实没有。

没有所属项目的对话不在任何卡片里。

## 工作记录

`GET /api/v1/workbench/activity` 要求 `from` 和 `to` 都是非负安全整数毫秒，起点早于终点，跨度最多 31 天。窗口含起点、不含终点。只要工作段与窗口相交，就给出整段及整段的产出，显示时再裁剪。`generated_at` 是本次读取的时刻。响应禁止缓存。参数非法返回 400 `workbench.invalid_request`，项目归属、运行或事件读不到返回 500 `workbench.read_failed`。

只取仍属于未删除项目的对话中的前台根运行。一次运行可以停下等人回答，再用原运行编号继续。直接用 `runs.start_ts` 到 `end_ts` 会把这段等待算进工作，强退后还可能把关机时间算进去。[执行结算](../../adapters/flow/execution-settlement/README.md)和 [EventStore](../../adapters/persistence/event-store/README.md) 提供分段事实。

- 每条 `run_execution_metrics` 结束一段。终点取事件时刻，往前推该次 `duration_ms` 得到起点。时长缺失、非数值、非有限、负数或推出负时间时不展示该段，仍保留结算分界。等回答记为 `waiting`，失败、取消和已收口暂停沿用 [conversation-activity](../conversation-activity/README.md) 的 `interrupted`，正常结束记为 `completed`。
- 仍在工作的段为 `running`，终点为空，按读取时刻判断交集。第一次执行从运行开始算，有过结算则取最后一次结算后追加的第一条事件，交互续跑时就是随接纳提交的答复。此刻等回答的运行没有开放段。
- 根或后代正等命令批准时，按 Commands 当前最早的待回复请求时刻结束该段，记为 `waiting`。已回复、处理中不算等待。审批读不到时标记 `approvals`，保留已结算段，省略无法确认的开放段。审批回复后没有独立的持久等待区间，历史用时只能按执行指标读取。
- 强退后启动恢复可能标记失败或收口暂停，不补写执行指标。已收口却缺少本次结算时，只算到运行最后一条持久事件。没有事件就不列。前一段已经结算、之后没有事件也不再补段。

逐段清单按段的最后活动时刻从近到远选取，合计最多 2000 段，不限对话数。遗漏时 `truncated` 为真。对话按最近活动排列，Agent 取入选的最近一段，段按起点升序。`functions/activitySegments.ts` 负责分段与选取，`functions/activityConversations.ts` 按根运行和登记时刻归入[行动账本](../../../../domains/action-ledger/README.md)的非用户产出。子运行不单列。每段每份文档只列一次，段内新建优先。账本读不到时保留工作段并标记 `progress`。只传身份、标题、时刻、结果和文档类型与动作，不传正文、命令、工具参数、路径或原始错误。

`GET /api/v1/workbench/activity/totals` 和清单共用分段、审批、产出归属、错误与缓存规则。汇总用全部相交段，按本机日历切格，首尾裁到查询范围。`three_hours` 从每天零点起每三小时一格，最多查 8 天。`day` 在零点切分，最多 32 天。`week` 在周一零点切分，最多 372 天。换夏令时仍以当地钟点为准。按最近有工作的格倒序列项目，同格按总用时倒序。传入 `project_id` 只查该项目，按用时列前 100 段对话，`row_count` 是全部有工作记录的对话数。

两条路径都返回 `previous_at`，表示 `from` 之前最近一次还在工作的时刻，没有更早的工作时为 `null`。只考虑在 `from` 之前开始的段，仍在工作按读取时刻收口。每段取终点和 `from - 1` 中较早的时刻，再取所有段里最晚的一个。例如从午夜读取时，昨晚 23 点到今天 1 点的工作会把上一页定位到昨天的最后一毫秒，避免跳过昨晚的一小时。

读取时，除了核对跨过起点的段，还按执行结算时刻沿事件索引倒读到首个有效段，另按运行结束时间索引读这之后的尾段和未结束运行。这样可以找回隔日续跑、强退和正在等审批的工作。展开项目时只取该项目的事实，先用该项目的运行结算索引确定查找上界，避免逐条翻过其他项目的记录。

## 一并确认

[命令入口](../core-cli/README.md#等用户处理的事)只请求，用户通过 [HTTP](../../../../features/workbench/README.md) 核对并答复。与总览共用待办来源，跳过进展正文和产出。默认按当前项目读取，其他项目只在明确扩展范围后参加确认，命令端只得到其他项目的件数。读取失败会提示重试，避免把缺失的来源当成没有待办。

[清单规则](./functions/workbenchBatch.ts)只使用读取时的事实。待审核任务默认通过，卡片选指定项或推荐项。无推荐且未指定、材料变化或缺失、问卷、命令审批都留给用户单独处理。退回给人的任务也需要单独处理。没有可处理项时直接返回。

[请求与答复](./orchestration/createWorkbenchBatches.ts)在同一 Host 只保留一份内存清单。清单出现、撤下和执行完成立即发 `workbench-changed`。等待期间请求方中止就撤下，重启不恢复，超时不代答。确认时先取走清单，防止重复执行。此后执行的是用户已勾选的动作，原命令断开不会撤销用户决定。

审核按批次号和条目号生成幂等键，走 `reviewWorkbenchTask`。答卡走 `answerAsUser`。分别使用原行版本和 Host 保留的材料版本，不能提交新版本替代。已变、消失或已处理的记 `changed`，失败记 `failed`，逐件独立，不重试。只把用户实际确认的结果写回原有业务记录。

## 已处理

`GET /api/v1/workbench/handled` 按动作时刻从新到旧列出用户在有效项目中处理过的事。`before` 是不含自身的毫秒上界，省略时包含读取时刻。请求非法返回 400 `workbench.invalid_request`，禁止缓存。提问、决策、任务独立读取，失败分别标 `questions`、`decisions`、`tasks`。多家任务插件中某一家失败，仍保留其他插件的结果。

- 工具答复按 Host 提交的 `tool_output` 时刻排列，认 `metadata.interaction`。标题与提问待办共用 `questionSummary`。单题只投影选项名、其他填写内容或文字答案。多题、跳过和其他工具不展开答复内容。命令审批没有持久的交互答复，不列入。
- 决策按 `answered_at` 排列。只取 `answered_by` 为 `user` 的原卡，排除主控代答、撤回和替换。都没选时 `option_label` 为 null，要求在 `note` 里，文案由界面给出。
- 任务只展示仍可打开的记录，审核和完成的口径由[项目工作项](../../../../../packages/plugin-host-contract/README.md#项目工作项)提供。

每个来源请求 51 条，任务插件还要带齐与第 51 条同一毫秒的动作。合并后不超过 50 件时全部返回，`next_before` 为空。超过 50 件时，以第 50 件的时刻为界，返回该毫秒和所有更晚的动作。`next_before` 取这个时刻，下一页只读更早的动作。一次批量改动 60 件任务也能在同一页看完。已处理不参与“需要你”计数。

## 计数

“等你处理”与侧栏共用汇总里的 attention_count。一份问卷、一次审批、一张开放的卡片、一条等用户的任务、一件未处理来件各算一条。只计入一次，读过、提醒过、排入对话都不等于处理完成。来件只贡献数量与按需读取的独立摘要，不加入项目 needs、项目排序、批量批准和删除对话的提示。任何计数来源失败时界面隐藏精确数字。运行与异常不计数。同一张决策卡被转交后仍是原卡，端口只返回一份。

汇总开始时只取一次本机时间，按日历确定今天和昨天零点 `since`。任务插件以今天为界区分逾期和今天起三天内到期，完成任务和最近产出都含 `since` 这个起点。`recent_output_count` 按项目统计期间改过的不同文档，不受最近三份和每项目回看 200 条的限制。

工作记录的时间格只累计与格相交的用时，并行执行分别相加。开放段算到读取时刻，最晚到查询终点。对话在每格和整行分别去重，零时长也算。清单按根运行取整段账目，汇总按项目和时间窗口取逐笔账目，避免传入全年运行编号。产出先按完整段归属，再按登记时刻落格，格与行各自按文档去重，每格只展示最近四份。账本不可用时保留用时并标记 `progress`。

排序规则在 `functions/compareProjects.ts` 与 `functions/projectNeeds.ts`。

## 哪些内容可以离开 Host

首页只给短而可读的对象，不给命令原文、路径和参数。`functions/projectRunStep.ts` 逐个工具写明哪个参数可以显示：文档名、搜索词、网址的域名。没列出的工具只给工具名，由界面换成“努力工作中”之类的说法。运行中的 `shell` 从断点读取 `description`，先经 `ShellCommandDescriptionSchema` 校验再按版面裁剪。待批准命令只读审批投影的说明。没有有效说明时，界面分别显示动作名或审批原因。

异常与审批的原因给稳定代码，说法归界面。

## 项目状态

状态由人或 Agent 写，系统不推断。任务数量和截止日看不出交付标准是否变了、关键依赖是否受阻，不能替代对现状的判断。`project_status_changes` 按项目追加判断，保留风险何时出现、谁重新确认过、何时解除的依据。内容相同也记录新时刻。清除时状态和说明都为空，保留署名和来源，已经无状态时再次清除不记。读取当前值时按项目索引取最后追加的一条，末条是清除就不显示。当前值没有单独副本，历史暂时没有读取接口或界面。

删除项目时级联清理全部历史，删除来源对话保留原来的对话编号。不要求有进展文档，取消指定和清除状态互不影响。

`PUT /api/v1/workbench/projects/:projectId/status` 接受 `WorkbenchProjectStatusInput`，同路径 `DELETE` 清除。成功返回 204，输入不合格返回 400，项目不存在返回 404。与 `linnya progress status` 共用 `changeProjectStatus`，由入口确定署名与来源对话，提交后发出失效信号。读取失败归入 `progress`。

## 进展文档

一个项目至多指定一份 Markdown 文档。表 `project_progress_documents` 按节点身份存，改名和移动后仍是同一份；进回收站或移到别的项目时按“没指定”处理，恢复后接着生效；节点彻底清除或项目删除时随之删除。总览显示文档最上面一段（`functions/takeLeadingSection.ts`），并注明还没确认的修改数。待确认修订数读不到时只缺数量：`pending_revision_count` 记为 `null` 并照常把 `progress` 标为不可用，文档标题、正文和打开入口保留；只有计数成功且没有对应记录时才是 0。

指定入口有两个：界面，以及 Agent 的 [`linnya progress`](../core-cli/README.md#进展文档)。

## 就地处理

以下路径均挂在 `/api/v1/workbench`。请求不合格返回 400 `workbench.invalid_request`，成功写入返回 204。

| 操作 | 接纳规则 |
| --- | --- |
| `POST /tasks/review` | 接收 `WorkbenchTaskReview`。按当前启用的来源转交，只有插件不认领文档时才继续。版本或审核状态变化、记录消失返回 409 `workbench.task_changed`。没有插件认领返回 404 `workbench.task_not_found`。重试沿用第一次的请求 ID |
| `GET /questions/:runId` | 从前台根运行和持久工具消息读出 `WorkbenchQuestionDetail`，只给问卷与公开身份。已回答、运行结束或其他工具的交互返回 409 `workbench.question_closed` |
| `POST /questions/:runId/answer` | 接收 `WorkbenchQuestionAnswer`，`answers` 为 `null` 表示跳过。由 conversation-control 的 `respond` 核对当前交互，校验必答、选项、上限和其他文字，用同一运行继续执行。交互已变同样返回 409。204 表示已接纳，后续运行状态从原来源读取 |

## 变化通知

`orchestration/connectWorkbenchChanges.ts` 把来源的失效通知合并成 `workbench-changed`，只带 `stepOnly`，不带内容，也不在这里读数据：

- 会改变计数或条目的事实合并 500 毫秒。侧栏角标一直可见，界面总会重读。
- 只换了工具步骤的合并 1 秒。总览没打开或窗口不可见时，界面不读。

文档内容、定时任务和插件启停已有各自发给界面的信号，由界面直接接，不在这里转发。

一次读取的开销主要在任务插件。新来源须支持一次传入多个项目，不能按项目或对话逐个查询。

## 接入新来源

- 任务类插件实现 `projectWorkItems`，合同在 [plugin-host-contract](../../../../../packages/plugin-host-contract/README.md#项目工作项)。
- 其他能力新增来源时，在组合根（`src/electron-main/routes/index.ts`）填读取端口，并把它的变化订阅加进 `additional`。

## 验证

`__tests__/workbenchActivity.sqlite.integration.test.ts` 经 HTTP 和真实 SQLite 验证问卷续跑、审批、启动恢复、跨日续跑、跨午夜向前翻页、逐日清单与周月年汇总对账、产出归属、上限与来源隔离。在 `TZ=America/New_York` 下运行还覆盖春秋换时。`__tests__/workbenchSummary.integration.test.ts` 用真实 SQLite 覆盖汇总、跨夏令时计数、来源隔离、进展文档、状态追加、清除、级联删除与变化合并。`__tests__/workbenchQuestion.sqlite.integration.test.ts` 经 HTTP 和 Flow 恢复原运行，验证模型收到的工具结果和已处理单题的答案。任务统计、交付、审核、批量改动 60 件任务后的整组翻页、三来源合并与失败隔离见 `packages/plugins/__tests__/baseWorkItems.sqlite.integration.test.ts`。

用 `pnpm exec vitest bench --run packages/plugins/__tests__/workbenchSummary.sqlite.bench.ts` 复测。Node 24、内存 SQLite，25 个项目、2000 段对话、7000 次运行（25 次活跃）、600 条任务（300 条等用户处理），审批、决策卡和定时任务为空。只量应用层读取，不含建库和 HTTP。30 次平均 52.72 毫秒，范围 42.00–66.65 毫秒，停用任务来源后平均 2.36 毫秒。原记录约 30–60 毫秒，其他来源合计约 4 毫秒。
