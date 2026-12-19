# Workbench（跨项目工作台的读取层）

把各 owner 已有的事实合成一份跨项目汇总，供 `GET /api/v1/workbench/summary` 使用。只读；唯一自己保存的数据是“每个项目指定哪份进展文档”。

合同是 [`@app/schemas/workbench`](../../../../../packages/schemas/src/workbench.ts)，入口是 `orchestration/readWorkbenchSummary.ts`，HTTP 在 [`features/workbench`](../../../../features/workbench/workbenchRouter.ts)，界面在 [Renderer workbench](../../../../../apps/renderer/domains/workbench/README.md)。

## 来源

| 内容 | 事实 owner | 说明 |
| --- | --- | --- |
| 正在跑的运行、异常 | [conversation-activity](../conversation-activity/README.md) 的同一套端口与分类 | 不另判“算不算在跑”。子任务挂在父运行下面 |
| 正在做哪一步 | 运行断点里登记为正在执行的工具调用 | 只取一个，没有就不显示，不拿做完的顶替 |
| 提问、审批 | [conversation-control](../conversation-control/) 的 `readPendingInteraction` 与审批控制 | 一段对话同时有两样时各算一条 |
| 决策卡 | [`conversation-decisions`](../conversation-decisions/README.md) 的 `listAwaitingUser` | 只给归用户处理、仍待答的摘要，汇总和角标不读材料文件 |
| 任务统计与待办 | 插件的 `projectWorkItems` 贡献 | 规则归插件，见下文 |
| 最近产出 | [行动账本](../../../../domains/action-ledger/README.md) 的 `readRecentProjectOutputs` | 只算 Agent 与插件的改动，每个项目最多三份。新建记录须属于同一项目和文档 |
| 定时任务被系统停用 | [scheduled-tasks](../scheduled-tasks/README.md) | 用户自己停的和一次性跑完的不算 |
| 谁派出的 | [`conversation-delegation`](../conversation-delegation/README.md) 的 `ConversationDelegationReader` | 按对话查 |

来源互相隔离：一个读不到只把它的名字写进 `unavailable`，其余照常给；项目列表读不到时整体失败。运行读不到时，提问和审批也标为未读取，因为它们挂在运行上。产出没有自己的来源名，读不到时记为 `progress`；派活关系读不到记为 `runs`。

没有启用任何任务插件时，项目的 `tasks` 是 `unavailable`，但 `unavailable` 列表里没有 `tasks`。界面据此区分“没启用”和“没读到”。

没有所属项目的对话不在任何卡片里。

## 计数

“需要你”等于所有待办条目数，没有别的算法：一份问卷、一次审批、一张开放的卡片、一条等用户的任务各算一条。运行与异常不计数。同一张决策卡被转交后仍是原卡，端口只返回一份。

排序规则在 `functions/compareProjects.ts` 与 `functions/projectNeeds.ts`。

## 哪些内容可以离开 Host

首页只给短而可读的对象，不给命令原文、路径和参数。`functions/projectRunStep.ts` 逐个工具写明哪个参数可以显示：文档名、搜索词、网址的域名。没列出的工具只给工具名，由界面换成“努力工作中”之类的说法。运行中的 `shell` 从断点读取 `description`，先经 `ShellCommandDescriptionSchema` 校验再按版面裁剪。待批准命令只读审批投影的说明。没有有效说明时，界面分别显示动作名或审批原因。

异常与审批的原因给稳定代码，说法归界面。

## 进展文档

一个项目至多指定一份 Markdown 文档。表 `project_progress_documents` 按节点身份存，改名和移动后仍是同一份；进回收站或移到别的项目时按“没指定”处理，恢复后接着生效；节点彻底清除或项目删除时随之删除。工作台显示文档最上面一段（`functions/takeLeadingSection.ts`），并注明还没确认的修改数。待确认修订数读不到时只缺数量：`pending_revision_count` 记为 `null` 并照常把 `progress` 标为不可用，文档标题、正文和打开入口保留；只有计数成功且没有对应记录时才是 0。

指定入口有两个：界面，以及 Agent 的 [`linnya progress`](../core-cli/README.md#进展文档)。

## 变化通知

`orchestration/connectWorkbenchChanges.ts` 把来源的失效通知合并成 `workbench-changed`，只带 `stepOnly`，不带内容，也不在这里读数据：

- 会改变计数或条目的事实合并 500 毫秒。侧栏角标一直可见，界面总会重读。
- 只换了工具步骤的合并 1 秒。工作台没打开或窗口不可见时，界面不读。

文档内容、定时任务和插件启停已有各自发给界面的信号，由界面直接接，不在这里转发。

一次读取的开销主要在任务插件：25 个项目、2000 段对话、7000 次运行、600 条任务时约 30 到 60 毫秒，其中其他来源合计约 4 毫秒。新来源须支持一次传入多个项目，不能按项目或对话逐个查询。

## 接入新来源

- 任务类插件实现 `projectWorkItems`，合同在 [plugin-host-contract](../../../../../packages/plugin-host-contract/README.md#项目工作项)。
- 其他能力新增来源时，在组合根（`src/electron-main/routes/index.ts`）填读取端口，并把它的变化订阅加进 `additional`。

## 验证

`__tests__/workbenchSummary.integration.test.ts` 用真实 SQLite 覆盖汇总、去重、来源隔离、进展文档与变化合并。任务规则的测试在 `packages/plugins/__tests__/baseWorkItems.sqlite.integration.test.ts`。
