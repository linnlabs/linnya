# Workbench（跨项目总览）

跨项目总览页面（代码标识沿用 `workbench`，界面文字统一为“总览”）。按项目汇总状态、任务进度、正在进行的工作、异常、昨天以来的产出，以及按动作分组的待办清单。数据来自 `GET /api/v1/workbench/summary` 及配套的就地处理接口，合同见 [`packages/schemas/src/workbench.ts`](../../../../packages/schemas/src/workbench.ts)，后端读取规则见[读取层](../../../../src/app-hosts/linnya/application/workbench/README.md)。

## 边界

- 本 domain 不引用其他 domain。Agent 名、步骤说法、审批与异常原因由 [`WorkbenchPage`](../../app/pages/WorkbenchPage/) 通过 `WORKBENCH_PRESENTATION_KEY` 注入；决策卡、问卷、命令审批、进展摘录与只读文档缩略图均由页面经插槽传入。
- 会让总览过时、但 Host 不转发的事件（文档改动、定时任务、插件启停）由 [`app/workflows/workbench`](../../app/workflows/workbench/) 接上。
- 业务规则全部放在 `functions/`，接口与提交放在 `adapters/` 和 `orchestration/`，界面状态与未提交草稿放在 `store/`，`ui/` 组件只做展示。

## 显示与交互规则

- **双栏结构**：左栏放项目两列网格与“昨天以来”产出，右栏宽 340px 吸顶放待办，按动作排序（`停下等你`、`等你选择`、`等你接手`、`等你验收`）；动作写在每行第二行，并用图标形状和颜色区分，分组标题只留给读屏。右栏高度不超过可视区，待办多时自己滚动。
- **外观**：浅灰画布上放白色卡片，底色规则见 [design.md](../../../../packages/renderer-ui/docs/design.md) 9.4。只有页名用大字号；加粗只给项目名和区块标题，待办标题用常规字重。颜色只出现在五处，含义固定：进度环与状态标签（项目状态）、待办图标（要你做什么）、逾期数字、运行中标记、中断标记。没有项目状态的卡片写“还没有写项目状态”，不留空白。
- **左栏原地切换**：点待办行或项目块（点项目名仍打开项目概览）在左栏原地切换为待办面板或项目面板，右栏保持不动；页面已经滚下去时，打开或切换面板会让面板开头回到视野内；关闭后恢复滚动位置与焦点。
- **就地处理**：
  - 决策卡：挂载 `DecisionCard`（`placement="workbench"`）。
  - 提问：`question_count !== null` 时按 `runId` 读全文（`GET /api/v1/workbench/questions/:runId`），复用对话的问卷题目与动作组件提交/跳过（`POST …/answer`），并关闭 Escape 跳过以免与关闭面板冲突；`question_count === null` 给打开原对话入口。
  - 命令审批：挂载对话的 `CommandApprovalPanel`（按对话筛选）。
  - 待审核任务：展示交付说明与最多 3 份真实只读预览缩略图，就地通过或退回并说明（`POST /api/v1/workbench/tasks/review`），`request_id` 每次提交生成、失败重试沿用；409 冲突提示“内容刚刚变了，请重新查看”并重读。
  - 项目状态：项目面板内支持修改/保存/清除项目状态词与一句话说明（`PUT/DELETE /api/v1/workbench/projects/:projectId/status`），以及指定/更换/取消进展文档。
- **外部变化与草稿**：正在查看的待办在别处处理后留在面板并提示“这件事已经处理了”，不突然跳走；问卷已选答案与任务退回说明在切走再切回时保留，应用重启后清空。
- **昨天以来**：统计任务完成数与文档产出数，展示最多 3 份 `at >= since` 且不与项目块底行重复的真实只读预览缩略图（进入视口挂载、离开释放，读不出时回退类型图标与标题）。
- **来源缺失与重读失败**：沿用未读取语义，顶部提示缺失来源并给“重新读取”，对应位置写“未读取”，不把未知显示成 0 或“没有等你处理的事”。

## 取数

`orchestration/startWorkbenchLifecycle.ts` 在应用启动时开始，先订阅再读。“需要你”的变化随时重读以驱动侧栏角标；只换工具步骤时，总览打开且窗口可见才读。同一时刻只有一个汇总请求，期间到达的变化在结束后补读一次。

## 文件

- `adapters/`：HTTP 客户端与 `WorkbenchHttpError`（区分 409 冲突）。
- `definitions/`：中英文文案目录（`workbenchMessageCatalog.ts`）与 presentation / target 合同。
- `functions/`：项目活跃/安静切分、已看异常过滤、待办排序分组、进度与昨天以来纯投影。
- `orchestration/`：汇总刷新、生命周期订阅、项目状态保存/清除、待审核任务幂等提交。
- `store/`：`workbenchStore` 保存最近一次汇总，`workbenchViewStore` 保存滚动位置、打开的面板与表单草稿。
- `ui/`：`OverviewView`、`OverviewProjectBlock`、`OverviewProjectPanel`、`OverviewNeedRail`、`OverviewNeedRow`、`OverviewNeedPanel`、`OverviewOutputThumb`、`OverviewNeedIcon`、`OverviewStatusBadge`、`OverviewProgressRing`、`OverviewProjectProgress`，以及复用的 `ProgressDocumentDialog`、`WorkbenchRunRow`、`WorkbenchNoticeList`、`WorkbenchTaskCounts`。
- `styles/`：`workbench.css` 是入口，按整页骨架、左栏首页、右栏待办、详情面板、列表行分文件。
- `testing/workbenchScenarios.ts`：符合最新合同的合成场景（含逾期、已误期、无状态、长文本、来源缺失、30 件待办、25 个项目等），供集成测试与开发夹具验收共用。
- 业务测试在 `app/pages/WorkbenchPage/WorkbenchPage.integration.test.ts`。
