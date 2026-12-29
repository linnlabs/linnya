# Workbench（跨项目总览）

跨项目总览页面（代码标识沿用 `workbench`，界面文字统一为“总览”）。保留三页：“等你处理”集中处理跨项目待办与外部来件，“项目”汇总状态与进度，“工作记录”按时间查看各项目的对话与产出。原生待办、项目与工作记录来自 `GET /api/v1/workbench/` 下的 `summary`、`activity`、`activity/totals`、`handled` 及配套的就地处理接口，合同见 [`packages/schemas/src/workbench.ts`](../../../../packages/schemas/src/workbench.ts)，后端读取规则见[读取层](../../../../src/app-hosts/linnya/application/workbench/README.md)；外部来件由页面经窄合同和插槽装配自[来件域](../inbox/README.md)。

## 边界

- 本 domain 不引用其他 domain。Agent 名、步骤说法、审批与异常原因由 [`WorkbenchPage`](../../app/pages/WorkbenchPage/) 通过 `WORKBENCH_PRESENTATION_KEY` 注入；决策卡、问卷、命令审批、来件详情、进展摘录与只读文档缩略图均由页面经插槽传入；外部来件分页列表通过窄只读投影 `OverviewIncomingFeed` 传入，不把来件塞入 `WorkbenchNeed`。
- 会让总览过时、但 Host 不转发的事件（文档改动、来件变更、定时任务、插件启停）由 [`app/workflows/workbench`](../../app/workflows/workbench/) 接上。
- 业务规则全部放在 `functions/`，接口与提交放在 `adapters/` 和 `orchestration/`，界面状态与未提交草稿放在 `store/`，`ui/` 组件只做展示。

## 显示与交互规则

- **页头**固定在内容之上。用 `PageSectionHeader` 的小号：图标与侧栏入口相同，标题和显示设置一行，页签在下一行。`SegmentedTabs` 显示当前三页（等你处理、项目、工作记录），页签与启动页选项共用 `definitions/overviewDisplay.ts` 里的页面顺序。待办和项目只显示大于零的计数，工作记录没有角标。待办总数与侧栏同读汇总的 `attention_count`（后端已合并来件，不手工相加），来源缺失、来件读取失败或重读失败时不显示数字。项目数含末行的安静项目。
- **外观**见 [design.md](../../../../packages/renderer-ui/docs/design.md) 9.4。单列表直接放在默认页面底色上，行间用发丝线。待办行、来件行和项目入口各自只有一个点击目标。`OverviewSplit` 在右侧就地展示详情，两侧独立滚动，内容窄于 720px 时只显示详情。关闭时恢复列表位置和焦点。
- **等你处理**统一列出阻塞运行的审批与提问、决策、退回待办、待验收任务和外部来件。顶部提供项目筛选（可按名称搜索，重名附项目标识）、类型筛选，选到「来件」时出现状态筛选（待处理 / 已处理 / 全部）。默认优先列出停下等你、等你选择、你的待办、等你验收（同类等得久的在前），最后是来件（最新收到的在前）；也可按等得最久或最新提出排序，并按项目或类型分组。先排序再分组，组按第一件出现的顺序排列；来件未读点仅用于来件并朗读“未读”，发出项标“已发送”。范围完整时才显示“筛选后 N 件”。上一件、下一件和方向键共用展开后的全部可见行。进行中却没有执行者的任务不列给用户，只在项目管理页标出，该由 Agent 核对或重新领取。说明取问卷题数、推荐项、交付或退回说明，审批有用途标题时才补原因。页尾保留“看已处理的”与“来件设置”。
- **已处理的**从列表末尾的“看已处理的”进入，打开详情面板时不显示这个入口。按处理当天分组，从新到旧一页接一页往前读，每行写当时的选择、回答或退回说明，点开回到原对话或原任务。看的过程中不插入新行，重新打开才重读。命令审批没有留存可追溯的答复，不在其中。Escape 或返回按钮回到待办，焦点落回入口。
- **外部来件与直达定位**：来件由应用页面经 `OverviewIncomingFeed` 与 `#incomingDetail` 插槽装配[来件域](../inbox/README.md)，来件读取失败只影响来件部分并就地重试，不阻断审批、决策、问卷、任务和项目进度。从通知直达具体来件时保留原筛选，在面板顶部临时提示来源并提供“返回原筛选”。旧本机偏好里若把启动页或上次页面设为 `inbox`，会在新三页枚举解析前迁入「等你处理 · 来件」并保留其余偏好。
- **项目**默认按状态严重度排列，同级沿用汇总顺序。可按最近动静、到期情况或当前语言的名称顺序排列。汇总没有单项截止时刻，到期排序先比较逾期数再比较三天内到期数，两者只显示更紧迫的一项。没有状态时不拿进展摘录代替。状态超过三天没更新时，列表把天数放在现状之后，隐藏现状或收窄为分栏时一并隐藏，卡片仍放在状态标签前。没有新动静的项目收在末行。列表和卡片共用内容投影，打开项目、新建对话放在面板头部。
- **显示设置**在当前页立即生效。三页分别保存显示项和布局、排序或分组。恢复默认只重置当前页。侧栏进入时按启动偏好选择页面，默认先看待办。通过[整页返回](../../app/layout/README.md)回到原页、面板和两侧滚动位置。只有显示偏好和上次看的页保存到本机。
- **就地处理**：
  - 决策卡：挂载 `DecisionCard`（`placement="workbench"`）。
  - 提问：`question_count !== null` 时按 `runId` 读全文（`GET /api/v1/workbench/questions/:runId`），复用对话的问卷题目与动作组件提交/跳过（`POST …/answer`），并关闭 Escape 跳过以免与关闭面板冲突；`question_count === null` 给打开原对话入口。
  - 命令审批：挂载对话的 `CommandApprovalPanel`（按对话筛选）。
  - 待审核任务：展示交付说明与最多 3 份真实只读预览缩略图，就地通过或退回并说明（`POST /api/v1/workbench/tasks/review`），`request_id` 每次提交生成、失败重试沿用；409 冲突提示“内容刚刚变了，请重新查看”并重读。
  - 项目状态：项目面板内支持修改/保存/清除项目状态词与一句话说明（`PUT/DELETE /api/v1/workbench/projects/:projectId/status`），以及指定/更换/取消进展文档。
- **一次确认多件**：用户在对话里要求一并同意后，Agent 请求的清单由 `app/workflows/workbench` 的 `WorkbenchBatchConfirmation` 弹出，停在哪一页都能看到。每件写明会通过任务还是选定哪个方案，可以去掉其中几件，确认一次后由 Host 逐件执行。不能一并处理的列在下面并写原因，不能勾选。清单只在 Host 内存里，请求方停止或断开就撤下。规则见[一并确认](../../../../src/app-hosts/linnya/application/workbench/README.md#一并确认)。
- **处理完之后**：面板停在原件上写明结果，由用户点“下一件”或返回，汇总此时已把它移出列表。不自动换成下一件，否则下一件的说明会被当成对刚才提交的回应。决策卡留着显示选了什么、对方读到没有，其余几种写“已通过”“已退回”或“已提交”。
- **谁提出的**：决策卡标题上方写提出者。外部 Agent 用它自报的名称，Linnya 里的 Agent 按那次运行的身份取注册表里的名称。
- **外部变化与草稿**：正在查看的待办在别处处理后留在面板并提示“这件事已经处理了”，不突然跳走；问卷已选答案与任务退回说明在切走再切回时保留，应用重启后清空。
- **来源缺失与重读失败**：沿用未读取语义，顶部提示缺失来源并给“重新读取”，对应位置写“未读取”，不把未知显示成 0 或“没有等你处理的事”。当前待办随所属来源一起消失时保留面板，提示最新状态未读取。
- **缺任务插件**：项目里有任务表、但提供任务的插件停用或卸载时，等你处理和已处理两页说明任务未计入、需要启用还是安装哪个插件，并给“打开插件页”。项目行写同一句短说明。没有任务表的项目不提示。判断和文案在 `functions/taskAvailability`，项目概览的“项目管理”说明页和插件页的停用、卸载确认共用它。

## 工作记录

- **长短**有日、周、月、年，选过的下次打开还在。今天所在的周、月、年显示到今天为止的最近 7 天、一个月、12 个月，并且总盖住整个当前周、月、年；更早的落在整周、整月、整年上，连着翻不漏也不重。一屏最多一年，往前翻到最早一次工作为止。规则在 `functions/activityRange.ts`，换长短时保留选中的那一天。没有选日期时一直跟着今天，过了零点自动换成新的一天。
- **时间线**在选“日”时显示。每个项目内一段对话一行，正在工作的在前，其次是停下等人的，最后按最近活动排序。项目顺序由各组第一行决定。时间轴至少四小时，今天到现在为止，刻度按可用宽度取整点。点对话名或工作条打开对话，聚焦和悬停工作条都能读到起止、工时和产出。
- **工作量图**在选周、月、年时显示。一行一个项目，一格分别是三小时、一天、一周，高度是这段时间的工作时间。项目行和展开的对话行用同一个尺度。工作时间是各对话相加，同时进行的会重复计。点一格看进去：一年的进到那一周，其余进到那一天。展开项目先列工作时间最长的五段对话，合同见 `WorkbenchActivityTotals`。一行只占一个 Tab 位，左右方向键逐格移动。放不下的刻度整个不写。
- **工作与等待**分别计算。工作段与当天取交集。间隔不足五分钟的段连成一条，工作时间只加各段时长。零时长的段仍有入口。今天最后一段为 `waiting` 且汇总中同项目、同对话仍有提问或待批命令时才画等待斜纹。点文字进入对应待办面板。已回复命令没有单独的等待记录，历史时长沿用执行指标。
- **产出**按文档身份去重。工作段提示显示真实起止和整段工时，清单显示当天工时。接口给整段产出，不含每份文档的登记时刻，跨日段在相交的每一天都能看到该段的文档。文档和对话走已有的 `WorkbenchTarget`。从外部返回恢复选中的日期、展开的项目和是否列全对话，滚动位置由 `useScrollRestore` 随内容变高逐次补写，清单和已处理列表借末尾的续读一直读到原处。
- **清单**从选中的那一天往前列，不分长短。每页七个日历日，快滚到底时接着读，下一页从更早的最近一次工作开始，没有工作的日子直接跨过。读失败时停下等用户重试，已读的不动。每个日历日按对话合并，从最近一次工作最晚的排起，时间列写这一天最后工作到几点：正在工作的写“现在”，做过零点的写 24:00。宽度不足时，多出的文档收进同一行的菜单。
- **显示设置**默认使用时间线，显示当前步骤、产出和已结束的对话。隐藏已结束的对话后，只保留正在工作和停下等人的对话，它们都属于今天，清单不再往前读。隐藏步骤仍保留等待入口与中断说明。

## 取数

角标和页签使用同一汇总。来件分页从接收时间起排，已处理筛选改用处理时间。顶部切换最早或最新时重新取第一页，后台刷新保留已展开页数。用户正在阅读详情或向下滚动时，新增事项先显示更新数量，选择更新或回顶部后重排。失效项立即移出，主动翻页直接追加。项目进展、任务和工作记录仍由原领域提供。


`orchestration/startWorkbenchLifecycle.ts` 在应用启动时开始，先订阅再读。“需要你”的变化随时重读以驱动侧栏角标；只换工具步骤时，总览打开且窗口可见才读。同一时刻只有一个汇总请求，期间到达的变化在结束后补读一次。

`orchestration/useOverviewActivity.ts` 只在工作记录页可见时读取。时间线和清单读逐段记录，工作量图读按格相加的结果，展开的项目另读自己的一份，都经过 `useWindowRead`：沿用总览的失效信号，同一窗口内合并补读；换窗口或离开时取消旧请求，迟到的结果不写回；重读失败保留当前窗口已读内容并提示读取时间。清单更早的几页和已处理列表由 `useOlderPages` 逐页读，读过的不随失效信号重读。换步骤只读汇总，直接用项目页的 `describeStep`。现在的时刻按分钟取自 `useHistoryTime` 共用时钟。

来源缺失时列出未读取项，审批缺失不推断开放段，进展缺失不统计产出。逐段记录达到后端上限时提示只显示近期记录，不报总数。

## 文件

- `adapters/`：HTTP 客户端与 `WorkbenchHttpError`（区分 409 冲突）。
- `definitions/`：中英文文案目录（`workbenchMessageCatalog.ts`）、显示偏好与页面状态、投影与插槽类型、presentation / target 合同。
- `functions/`：`overviewProjection` 排序分组与项目进度，`workbenchProjects` 活跃与安静切分、已看异常过滤和来源判断，`projectDisplay` 列表与卡片的显示规则，`overviewDisplay` 本机偏好解析与启动页选择。`activityTime` 计算日界和时长，`activityRange` 决定看哪一段、怎么往前翻，`activityProjection` 合并、分组与排序，`activityTimeline` 计算刻度与条形位置，`activityText` 与 `activityRangeText` 生成界面和读屏文字，`handledProjection` 按天排列已处理的事，`batchProjection` 给确认清单分组并汇总执行结果。
- `orchestration/`：汇总刷新、生命周期订阅、按窗口读取与往前续读、待办切换与完成后的前进、项目状态保存与清除、待审核任务幂等提交、确认清单的读取与答复。
- `store/`：`workbenchStore` 保存汇总，`workbenchViewStore` 保存本次会话的页、面板、位置和草稿，`overviewDisplayStore` 通过 Renderer 的 Pinia 持久化保存本机偏好，`workbenchBatchStore` 保存正在等确认的清单。
- `ui/`：`OverviewView` 负责加载状态、未读取提示、入口迁移和切页。`OverviewHeader` 装配三页签与 `OverviewDisplaySettings`。`OverviewNeedsPage`、`OverviewProjectsPage` 共用 `OverviewSplit`，`OverviewNeedsPage` 统一渲染原生待办与来件行、筛选条、`OverviewNeedPanel` 与 `OverviewIncomingPanel`，在打开已处理时换成 `OverviewHandledPage`。`OverviewActivityPage` 装配 `ActivityHeader`、`ActivityTimeline`、`ActivityRangeChart` 和 `ActivityLog`，悬停详情共用 `useHoverDetail`。`OverviewOutputThumb` 仅在待验收交付物中使用。
- `styles/`：`workbench.css` 是入口，按整页骨架、设置、待办、项目、工作记录、面板与行分文件。
- `testing/`：`workbenchProjectSamples` 提供项目样本，`workbenchScenarios` 经正式合同解析生成场景，供[页面集成测试](../../app/pages/WorkbenchPage/WorkbenchPage.integration.test.ts)与[开发夹具](../../app/fixtures/workbench-overview/)共用。夹具支持切换场景、语言和三套主题。

[工作记录集成测试](../../app/pages/WorkbenchPage/WorkbenchActivity.integration.test.ts)与夹具共用 `testing/workbenchActivitySamples.ts` 和 `workbenchHandledSamples.ts`。在 `?fixture=workbench-overview` 切到工作记录，默认 `busy` 有一年多的数据，其中留了一个月空档。追加 `&scenario=empty`、`partial`、`truncated`、`longText` 或 `fortyRows` 分别检查空记录、来源缺失、截断、长名称与长页。
