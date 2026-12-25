# Base 记录详情面板

本目录承载 `@plugin/base` 独立的右侧记录详情界面块，与网格目录（[`../grid`](../grid/README.md)）平级，仅通过共用合同 `BaseRowWindowSource` 读写记录与反查引用，不持有任务或页面编排规则。

## 目录结构

| 目录 / 文件 | 职责 |
| --- | --- |
| [`definitions/recordDetailTypes.ts`](./definitions/recordDetailTypes.ts) | 字段条目、反向引用条目与视图内导航状态类型 |
| [`definitions/recordDetailMessages.ts`](./definitions/recordDetailMessages.ts) | 详情面板本地文案键（`base.detail.*`）与中英文默认值表 |
| [`functions/detailWidth.ts`](./functions/detailWidth.ts) | 详情栏宽度范围、拖动后的宽度、本机存值解析，以及并排 / 浮起判断 |
| [`functions/recordDetailFields.ts`](./functions/recordDetailFields.ts) | 合并可见列与隐藏列（去重）、按记录标题规则拆分顶部标题列与正文列、解析反查字段名；空值与通栏判断、位置行文案选择、“被引用”分区出现条件、详情 `Esc` 是否该关面板 |
| [`functions/recordHistoryView.ts`](./functions/recordHistoryView.ts) | 把 `source.readHistory` 的账目换成详情栏条目：执行者名称、时间、整行动作说明、按当前表头的列名，以及哪些旧值可以恢复 |
| [`orchestration/useRecordHistory.ts`](./orchestration/useRecordHistory.ts) | 把随记录读到的改动记录换算成详情栏条目 |
| [`orchestration/readRecordCompanions.ts`](./orchestration/readRecordCompanions.ts) | 同时读取一条记录的附属内容：改动记录、被引用、任务说明；某一项失败只影响自己的分区 |
| [`orchestration/useRecordCompanion.ts`](./orchestration/useRecordCompanion.ts) | 一项附属内容的显示值：跟着记录快照整体换，同一条记录自己又变了才单独重读，读完再替换 |
| [`orchestration/useRecordDetailWidth.ts`](./orchestration/useRecordDetailWidth.ts) | 左缘把手的拖动与键盘调宽、松手后存到本机、观察所在横向区宽度决定是否浮起 |
| [`orchestration/readRecordDetail.ts`](./orchestration/readRecordDetail.ts) | 定位、计数并读取单条记录（含全部可见与隐藏列及按容器全表回读的兜底），连同附属内容一起交出，供面板刷新与打开前预读共用 |
| [`orchestration/useRecordDetailOpen.ts`](./orchestration/useRecordDetailOpen.ts) | 打开详情前的预读、慢读兜底（超过 150ms 移交在途读取并显示读取态）、代次防竞态与同一行去重 / 跨分组重定位 |
| [`orchestration/useRecordDetail.ts`](./orchestration/useRecordDetail.ts) | 接纳预读结果或实时读取当前记录全部列（含隐藏列）、按当前视图顺序切换上下条、经 `source.readBacklinks` 读取被引用列表，以及复用网格 `useGridEditController` 执行就地编辑与版本冲突处理 |
| [`ui/BaseRecordDetailPanel.vue`](./ui/BaseRecordDetailPanel.vue) | 基于 `@linnya/renderer-ui` `DETAIL_PANE_CLASSES` 的详情栏根组件：标题原位编辑、头部导航与“更多”、字段区、被引用分区、字段浮层 |
| [`ui/BaseRecordDetailHistory.vue`](./ui/BaseRecordDetailHistory.vue) | 改动记录分区：倒序列出谁、何时、哪列从什么改成什么，Agent 改的可打开对话，悬停显示“恢复这个值” |
| [`ui/BaseRecordDetailFieldRow.vue`](./ui/BaseRecordDetailFieldRow.vue) | 单列字段项（左列 12px 列类型图标与字段名、右列字段值；长文本与图片名在上、值在下），直接复用网格的 `GridCellEditorRegistry`、`BaseGridCellDisplay`、`BaseGridCellEditor`（`layout="in-flow"`）与 `BaseGridCellSourceBadge` |
| [`ui/BaseRecordDetailTaskSection.vue`](./ui/BaseRecordDetailTaskSection.vue) | 任务分区：经手人与对话、领取 / 交付时间、最近活动（与字段同一套左标签右值的属性行）、通过 / 填写意见并通过 / 退回 / 放回待办 / 取消任务，以及意见与退回表单（同一时间只开一个，开着时表单里的确认是唯一主操作） |
| [`ui/BaseRecordDetailTaskNoteList.vue`](./ui/BaseRecordDetailTaskNoteList.vue) | 任务分区里的一组说明：“审核记录”（交付说明、退回意见、审核意见）和“交接说明”（释放时留给下一位领取者的话）各一组，按时间倒序默认展开最近 3 条 |
| [`styles/baseRecordDetail.css`](./styles/baseRecordDetail.css) | 栏宽与标签列宽变量、左缘调宽把手、侧栏形态标题固定只滚正文、浮起形态、字段属性行排布、标题与字段值的原位编辑外观、空态（不覆写或复制 `.linnya-ui-detail-pane*`） |

字段的浮层编辑（单选、多选、状态、日期、关系、图片、交给谁、周期）直接用网格的 `BaseGridEditorPopover`，“更多”菜单直接用网格的 `BaseGridRowMenu`，本目录不再各有一份。

## 关键不变量

1. **同一套显示与编辑器**：[全部 21 种列类型](../grid/functions/cellEditorRegistrations.ts)（含文件列）均通过 `GridCellEditorRegistry`、`BaseGridCellDisplay`、`BaseGridCellEditor`、`BaseGridChoiceAndDateEditor`、`BaseGridColorEditor` 与 `BaseGridStructuredEditor` 呈现和编辑，不另建第二套编辑器。
2. **完整列与隐藏列**：显示标题列取整张表按布局顺序的第一个文字列，表里没有文字列时退回当前视图第一列；写入标题、查找与关联引用名称只认文字列（见 [base README](../../../../README.md)）。标题列在当前视图被隐藏时仍读取并显示在顶部，且不再重复进入正文或隐藏字段。其余可见字段排成属性表：左列字段名（带 12px 类型图标，列宽 104px 与任务事实共用），右列值，单行值高 28px 与原位编辑框一致；多行长文本和有图的图片列改为名在上、值在下占满整宽；隐藏字段默认折叠到底部按钮下（表格视图写“N 个隐藏字段”，看板与画廊写“N 个未显示在卡片上的字段”），按需展开查看与编辑；“被引用”区块紧随字段区末尾。
3. **外观、快捷键与浮层栈**：容器结构严格绑定 `@linnya/renderer-ui` 的 `DETAIL_PANE_CLASSES`；面板打开期间一直登记在 `useEscapeLayer` 浮层栈里（编辑时也不出栈），之后打开的字段浮层、菜单都压在它上面，`Esc` 先关它们。面板这一层收到 `Esc` 时：正在原位编辑就只取消编辑并把焦点还给该字段；否则只有焦点在面板里（或焦点落在页面空白处、或处于放大查看）才关闭面板，焦点在表格里按 `Esc` 留给表格自己处理。关闭时调用 `restoreFocus`（或回退到打开前的网格单元格）归还焦点；上一条 / 下一条记录支持面板内 `K` / `J` 与文档内 `Alt+ArrowUp` / `Alt+ArrowDown`（编辑或模态浮层打开时不拦截），放大 / 还原支持 `Cmd/Ctrl+Enter`。
4. **数据源隔离与两种读法**：只通过 `BaseRowWindowSource`（`locate`、`count`、`readWindow`、`writeCell`、`readBacklinks`、`readHistory`、`subscribe`）工作。表格页的 `table.source` 按当前视图读，传入的筛选、排序会被换成视图的；本条被当前筛选排除、同表被引用记录这类按全表读的取数只能走另给的 `tableRows`（`BaseQueryRowReader`，照传入查询读），两者类型不同，不能互相顶替。分组网格里位置和上下条按屏幕顺序（组的先后、组内顺序）；编辑当前记录期间收到的远端变更推迟到提交或取消后再刷新，守住草稿与版本冲突语义。
5. **原位编辑**：标题原位重命名复用 `@linnya/renderer-ui` 的多行 `InlineTextInput`（`multiline`），阅读态预留同款边框与内边距，切换时高度与文字位置不跳；`Enter` 提交、`Shift+Enter` 不换行也不提交、`Esc` 取消、失焦提交，输入法组字中不提前提交；冲突与错误状态紧随标题下方呈现。其余正文文字类字段沿用 `BaseGridCellEditor`，校验提示在输入框下占一行、推开后面的字段（网格格子里仍浮在下一行上），浮层类字段点外部即提交草稿，与网格一致。值被别的记录占用时，标题、正文和浮层的说明后面都有“打开该记录”（网格的 `BaseGridOpenConflictButton`）：先读到再换过去，不在当前筛选结果里也能打开，读不到就用宿主通知说明原因并留在原处。没提交的输入按记录放下，换回那条时连同说明一起接上；关掉详情即放弃。
6. **面板说清自己在干什么**：位置行写“视图名 · 第 n / m 条”；“被引用”分区只在数据源支持反查且确有引用（或读取失败需要提示）时出现并带数量。引用按来源表和关系列分组，每组先显示五行，可独立展开。目标改值后尚未更新的来源排在组首（任务表只对依据、产出关系提示，前置等关系的目标改状态是常事，不提示），任务来源和有状态列的来源显示状态，其他来源显示标题后第一列的摘要。点行可打开对应记录，打不开来源记录或对话时用宿主通知说明原因，没有宿主的独立页面不响应；只有标题列的表在字段区说明下一步，有列操作权限时给“新建列”按钮（复用表格的新建列弹层）；空字段显示占位色的“未填写”；来源标记与网格同一规则，只标 Agent 写入，不压在值上。
7. **“更多”与网格行菜单同源**：复制、在下方新建、移入回收站由持有网格的一方通过 `runRecordAction` 执行，复制或新建出来的记录直接在详情里打开。看板与画廊目前没有这组记录动作，详情里也就不显示“更多”。
8. **可调栏宽、窄区浮起、放大盖住表格区**：详情栏初始宽 380px，查看者拖动左缘把手（或聚焦后用方向键、Home / End）在 320～720px 间调整，双击回到 380；宽度是每位查看者的阅读偏好，记在本机存储、所有表共用，不进表格布局，换宽度不影响协作者。详情所在横向区放不下“网格最窄可用宽 536 + 详情栏宽”时详情浮在表格上方并带左侧阴影，表格保持原宽不被挤压，否则两者并排；判断由 `useRecordDetailWidth` 观察区宽做出（栏宽可变，固定断点的容器查询不再适用）。536 = 行号列 52 + 标题列与两列默认宽各 140 = 420 + 尾部新建列 44 + 20 竖滚动条与余量，栏宽 380 时临界点仍是 916：实测区宽 916 时网格 536、三列完整可见无横向溢出，915 时详情浮起，侧栏开合跨过临界点时不会短暂把三列表挤出横向滚动条。存在 Agent 审阅条时，浮起形态的底边让到审阅条上方（网格、看板、画廊各自按底部布局留出高度），保持审阅条原位完整可点，并排与放大形态不受影响。侧栏形态标题行固定，只有正文滚动。放大查看铺满整个表格区（含视图工具条），定位容器由调用方提供，此时不显示调宽把手。
9. **改动记录与恢复**：详情底部的“改动记录”一次读最近 50 条，不分页；Host 每行只留最近 50 版快照，读满时末尾说明更早的已不在这里。列名按当前表头显示，已删除的列不再列出。旧值在后端按列的当前定义换成显示文字，选项被删或列改过类型后旧值已不合定义时写“已不适用的旧值”，不给恢复。“恢复这个值”与手动改这一格走同一条写入：用当前版本写回旧值、记一步撤销、冲突时在字段上提示，写成后行版本变化，记录重读，恢复本身成为最新一条。勾选列只能切换，当前值已等于旧值时不写。
10. **换记录时整页一起换**：点另一条记录后，面板先保留上一条的全部内容，等新记录和它的附属内容（改动记录、被引用、任务说明）都读到，再在同一帧换上，超过 300ms 才把旧内容变淡。分区不自己监听 `rowId` 清空或重读，否则会先空一帧，或在新标题下短暂露出上一条的内容。新增跟着记录走的分区时，读取加进 `readRecordCompanions`，显示用 `useRecordCompanion`。
