# Workbench（跨项目总览）

跨项目总览页面（代码标识沿用 `workbench`，界面文字统一为“总览”）。“等你处理”集中处理跨项目待办，“项目”汇总状态与进度，“工作记录”按时间查看各项目的对话与产出。数据来自 `GET /api/v1/workbench/summary`、`GET /api/v1/workbench/activity` 及配套的就地处理接口，合同见 [`packages/schemas/src/workbench.ts`](../../../../packages/schemas/src/workbench.ts)，后端读取规则见[读取层](../../../../src/app-hosts/linnya/application/workbench/README.md)。

## 边界

- 本 domain 不引用其他 domain。Agent 名、步骤说法、审批与异常原因由 [`WorkbenchPage`](../../app/pages/WorkbenchPage/) 通过 `WORKBENCH_PRESENTATION_KEY` 注入；决策卡、问卷、命令审批、进展摘录与只读文档缩略图均由页面经插槽传入。
- 会让总览过时、但 Host 不转发的事件（文档改动、定时任务、插件启停）由 [`app/workflows/workbench`](../../app/workflows/workbench/) 接上。
- 业务规则全部放在 `functions/`，接口与提交放在 `adapters/` 和 `orchestration/`，界面状态与未提交草稿放在 `store/`，`ui/` 组件只做展示。

## 显示与交互规则

- **页头**固定在内容之上。`PageSectionHeader` 保留读屏标题，`SegmentedTabs` 显示当前已交付的页面，页签与启动页选项共用 `definitions/overviewDisplay.ts` 里的页面顺序。待办和项目只显示大于零的计数，工作记录没有角标。待办总数与侧栏同读汇总的 `needs_user_count`，来源缺失或重读失败时不显示数字。项目数含末行的安静项目。
- **外观**见 [design.md](../../../../packages/renderer-ui/docs/design.md) 9.4。单列表直接放在默认页面底色上，行间用发丝线。待办行和项目入口各自只有一个点击目标。`OverviewSplit` 在右侧就地展示详情，两侧独立滚动，内容窄于 720px 时只显示详情。关闭时恢复列表位置和焦点。
- **等你处理**默认按动作排序（停下等你、等你选择、等你接手、等你验收），同类等得久的在前，也可按等待时间或最新提出排序。先排序再分组，组按第一件出现的顺序排列。上一件、下一件、方向键和提交后自动前进共用展开后的全部行。说明取问卷题数、推荐项、交付或退回说明，审批有用途标题时才补原因。
- **项目**默认按状态严重度排列，同级沿用汇总顺序。可按最近动静、到期情况或当前语言的名称顺序排列。汇总没有单项截止时刻，到期排序先比较逾期数再比较三天内到期数，两者只显示更紧迫的一项。没有状态时不拿进展摘录代替。状态超过三天没更新时，列表把天数放在现状之后，隐藏现状或收窄为分栏时一并隐藏，卡片仍放在状态标签前。没有新动静的项目收在末行。列表和卡片共用内容投影，打开项目、新建对话放在面板头部。
- **显示设置**在当前页立即生效。三页分别保存显示项和布局、排序或分组。恢复默认只重置当前页。侧栏进入时按启动偏好选择页面，默认先看待办。通过[整页返回](../../app/layout/README.md)回到原页、面板和两侧滚动位置。只有显示偏好和上次看的页保存到本机。
- **就地处理**：
  - 决策卡：挂载 `DecisionCard`（`placement="workbench"`）。
  - 提问：`question_count !== null` 时按 `runId` 读全文（`GET /api/v1/workbench/questions/:runId`），复用对话的问卷题目与动作组件提交/跳过（`POST …/answer`），并关闭 Escape 跳过以免与关闭面板冲突；`question_count === null` 给打开原对话入口。
  - 命令审批：挂载对话的 `CommandApprovalPanel`（按对话筛选）。
  - 待审核任务：展示交付说明与最多 3 份真实只读预览缩略图，就地通过或退回并说明（`POST /api/v1/workbench/tasks/review`），`request_id` 每次提交生成、失败重试沿用；409 冲突提示“内容刚刚变了，请重新查看”并重读。
  - 项目状态：项目面板内支持修改/保存/清除项目状态词与一句话说明（`PUT/DELETE /api/v1/workbench/projects/:projectId/status`），以及指定/更换/取消进展文档。
- **外部变化与草稿**：正在查看的待办在别处处理后留在面板并提示“这件事已经处理了”，不突然跳走；问卷已选答案与任务退回说明在切走再切回时保留，应用重启后清空。
- **来源缺失与重读失败**：沿用未读取语义，顶部提示缺失来源并给“重新读取”，对应位置写“未读取”，不把未知显示成 0 或“没有等你处理的事”。当前待办随所属来源一起消失时保留面板，提示最新状态未读取。

## 工作记录

- **时间线**按本机日历选一天。每个项目内一段对话一行，正在工作的在前，其次是停下等人的，最后按最近活动排序。项目顺序由各组第一行决定。时间轴至少四小时，今天到现在为止，刻度按可用宽度取整点。点对话名或工作条打开对话，聚焦和悬停工作条都能读到起止、工时和产出。
- **工作与等待**分别计算。工作段与当天取交集。间隔不足五分钟的段连成一条，工作时间只加各段时长。零时长的段仍有入口。今天最后一段为 `waiting` 且汇总中同项目、同对话仍有提问或待批命令时才画等待斜纹。点文字进入对应待办面板。已回复命令没有单独的等待记录，历史时长沿用执行指标。
- **产出**按文档身份去重。工作段提示显示真实起止和整段工时，清单显示当天工时。接口给整段产出，不含每份文档的登记时刻，跨日段在相交的每一天都能看到该段的文档。文档和对话走已有的 `WorkbenchTarget`。从外部返回恢复选中的日期、清单天数和滚动位置。
- **清单**从最近七个日历日开始，每次多读七天，最多二十八天。每个日历日按对话合并，从最近一次工作最晚的排起，时间列写这一天最后工作到几点：正在工作的写“现在”，做过零点的写 24:00。宽度不足时，多出的文档收进同一行的菜单。
- **显示设置**默认使用时间线，显示当前步骤、产出和已结束的对话。隐藏已结束的对话后，只保留正在工作和停下等人的对话。隐藏步骤仍保留等待入口与中断说明。

## 取数

`orchestration/startWorkbenchLifecycle.ts` 在应用启动时开始，先订阅再读。“需要你”的变化随时重读以驱动侧栏角标；只换工具步骤时，总览打开且窗口可见才读。同一时刻只有一个汇总请求，期间到达的变化在结束后补读一次。

`orchestration/useOverviewActivity.ts` 只在工作记录页可见时读取。运行和文档变化沿用总览的失效信号，同一窗口内合并补读。换步骤只读汇总，直接用项目页的 `describeStep`。现在的时刻按分钟取自 `useHistoryTime` 共用时钟。换日、切换布局或离开时取消旧请求，迟到的结果不写回。重读失败保留当前窗口已读内容并提示读取时间。来源缺失时列出未读取项，审批缺失不推断开放段，进展缺失不统计产出。达到后端上限时提示只显示近期记录。

## 文件

- `adapters/`：HTTP 客户端与 `WorkbenchHttpError`（区分 409 冲突）。
- `definitions/`：中英文文案目录（`workbenchMessageCatalog.ts`）、显示偏好与页面状态、投影与插槽类型、presentation / target 合同。
- `functions/`：`overviewProjection` 排序分组与项目进度，`workbenchProjects` 活跃与安静切分、已看异常过滤和来源判断，`projectDisplay` 列表与卡片的显示规则，`overviewDisplay` 本机偏好解析与启动页选择。`activityTime` 计算日界和时长，`activityProjection` 合并、分组与排序，`activityTimeline` 计算刻度与条形位置，`activityText` 生成状态与读屏描述。
- `orchestration/`：汇总刷新、生命周期订阅、待办切换与完成后的前进、项目状态保存与清除、待审核任务幂等提交。
- `store/`：`workbenchStore` 保存汇总，`workbenchViewStore` 保存本次会话的页、面板、位置和草稿，`overviewDisplayStore` 通过 Renderer 的 Pinia 持久化保存本机偏好。
- `ui/`：`OverviewView` 负责加载状态、未读取提示和切页。`OverviewHeader` 装配页签与 `OverviewDisplaySettings`。`OverviewNeedsPage`、`OverviewProjectsPage` 共用 `OverviewSplit`。`OverviewActivityPage` 装配 `ActivityTimeline` 和 `ActivityLog`。`OverviewOutputThumb` 仅在待验收交付物中使用。
- `styles/`：`workbench.css` 是入口，按整页骨架、设置、待办、项目、工作记录、面板与行分文件。
- `testing/`：`workbenchProjectSamples` 提供项目样本，`workbenchScenarios` 经正式合同解析生成场景，供[页面集成测试](../../app/pages/WorkbenchPage/WorkbenchPage.integration.test.ts)与[开发夹具](../../app/fixtures/workbench-overview/)共用。夹具支持切换场景、语言和三套主题。

[工作记录集成测试](../../app/pages/WorkbenchPage/WorkbenchActivity.integration.test.ts)与夹具共用 `testing/workbenchActivitySamples.ts`。在 `?fixture=workbench-overview` 切到工作记录，默认 `busy` 有当日、前一天和此前各周的数据。追加 `&scenario=empty`、`partial`、`truncated`、`longText` 或 `fortyRows` 分别检查空记录、来源缺失、截断、长名称与长页。
