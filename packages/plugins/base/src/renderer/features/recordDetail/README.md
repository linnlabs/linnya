# Base 记录详情面板

本目录承载 `@plugin/base` 独立的右侧记录详情界面块，与网格目录（[`../grid`](../grid/README.md)）平级，仅通过共用合同 `BaseRowWindowSource` 读写记录与反查引用，不持有任务或页面编排规则。

## 目录结构

| 目录 / 文件 | 职责 |
| --- | --- |
| [`definitions/recordDetailTypes.ts`](./definitions/recordDetailTypes.ts) | 字段条目、反向引用条目与视图内导航状态类型 |
| [`definitions/recordDetailMessages.ts`](./definitions/recordDetailMessages.ts) | 详情面板本地文案键（`base.detail.*`）与中英文默认值表 |
| [`functions/recordDetailFields.ts`](./functions/recordDetailFields.ts) | 合并可见列与隐藏列（去重）、拆分顶部标题列与正文列、解析反查字段名；空值与通栏判断、位置行文案选择、“被引用”分区出现条件、详情 `Esc` 是否该关面板 |
| [`orchestration/useRecordDetail.ts`](./orchestration/useRecordDetail.ts) | 读取当前记录全部列（含隐藏列）、按当前视图顺序切换上下条、经 `source.readBacklinks` 读取被引用列表，以及复用网格 `useGridEditController` 执行就地编辑与版本冲突处理 |
| [`ui/BaseRecordDetailPanel.vue`](./ui/BaseRecordDetailPanel.vue) | 基于 `@linnya/renderer-ui` `DETAIL_PANE_CLASSES` 的详情栏根组件：标题原位编辑、头部导航与“更多”、字段区、被引用分区、字段浮层 |
| [`ui/BaseRecordDetailFieldRow.vue`](./ui/BaseRecordDetailFieldRow.vue) | 单列字段项（12px 列类型图标与字段名在上、字段值在下），直接复用网格的 `GridCellEditorRegistry`、`BaseGridCellDisplay`、`BaseGridCellEditor`（`layout="in-flow"`）与 `BaseGridCellSourceBadge` |
| [`ui/BaseRecordDetailTaskSection.vue`](./ui/BaseRecordDetailTaskSection.vue) | 任务分区：认领人、最近活动、通过 / 退回 / 放回待办 / 取消任务与退回说明表单 |
| [`styles/baseRecordDetail.css`](./styles/baseRecordDetail.css) | 栏宽变量、字段单列排布、标题与字段值的原位编辑外观、空态（不覆写或复制 `.linnya-ui-detail-pane*`） |

字段的浮层编辑（单选、多选、状态、日期、关系、图片、交给谁、周期）直接用网格的 `BaseGridEditorPopover`，“更多”菜单直接用网格的 `BaseGridRowMenu`，本目录不再各有一份。

## 关键不变量

1. **同一套显示与编辑器**：所有 13 种列类型均通过 `GridCellEditorRegistry`、`BaseGridCellDisplay`、`BaseGridCellEditor`、`BaseGridChoiceAndDateEditor` 与 `BaseGridStructuredEditor` 呈现和编辑，不另建第二套编辑器。
2. **完整列与隐藏列**：标题列固定在顶部，其余可见字段以单列“字段名（带 12px 类型图标）在上、值在下”排布；隐藏字段默认折叠到底部按钮下（表格视图写“N 个隐藏字段”，看板与画廊写“N 个未显示在卡片上的字段”），按需展开查看与编辑；“被引用”区块紧随字段区末尾。
3. **外观、快捷键与浮层栈**：容器结构严格绑定 `@linnya/renderer-ui` 的 `DETAIL_PANE_CLASSES`；面板打开期间一直登记在 `useEscapeLayer` 浮层栈里（编辑时也不出栈），之后打开的字段浮层、菜单都压在它上面，`Esc` 先关它们。面板这一层收到 `Esc` 时：正在原位编辑就只取消编辑并把焦点还给该字段；否则只有焦点在面板里（或焦点落在页面空白处、或处于放大查看）才关闭面板，焦点在表格里按 `Esc` 留给表格自己处理。关闭时调用 `restoreFocus`（或回退到打开前的网格单元格）归还焦点；上一条 / 下一条记录支持面板内 `K` / `J` 与文档内 `Alt+ArrowUp` / `Alt+ArrowDown`（编辑或模态浮层打开时不拦截），放大 / 还原支持 `Cmd/Ctrl+Enter`。
4. **数据源隔离**：只通过 `BaseRowWindowSource`（`locate`、`count`、`readWindow`、`writeCell`、`readBacklinks`、`subscribe`）工作；编辑当前记录期间收到的远端变更推迟到提交或取消后再刷新，守住草稿与版本冲突语义。
5. **原位编辑**：标题原位重命名复用 `@linnya/renderer-ui` 的多行 `InlineTextInput`（`multiline`），阅读态预留同款边框与内边距，切换时高度与文字位置不跳；`Enter` 提交、`Shift+Enter` 不换行也不提交、`Esc` 取消、失焦提交，输入法组字中不提前提交；冲突与错误状态紧随标题下方呈现。其余正文文字类字段沿用 `BaseGridCellEditor`，浮层类字段点外部即提交草稿，与网格一致。
6. **面板说清自己在干什么**：位置行写“视图名 · 第 n / m 条”；“被引用”分区只在数据源支持反查且确有引用（或读取失败需要提示）时出现并带数量；只有标题列的表在字段区说明下一步，有列操作权限时给“新建列”按钮（复用表格的新建列弹层）；空字段显示占位色的“未填写”；来源标记与网格同一规则，只标 Agent 写入，不压在值上。
7. **“更多”与网格行菜单同源**：复制、在下方新建、移入回收站由持有网格的一方通过 `runRecordAction` 执行，复制或新建出来的记录直接在详情里打开。看板与画廊目前没有这组记录动作，详情里也就不显示“更多”。
8. **窄表浮起、宽表并排、放大盖住表格区**：详情栏宽 380px（`--base-record-detail-width`）。表格区（工具条加表格与详情）是一个尺寸容器，宽度不到 916px 时详情浮在表格上方并带左侧阴影，表格保持原宽不被挤压；916px 及以上两者并排。916 = 网格最窄可用宽 536（行号列 52 + 标题列与两列默认宽各 140 = 420 + 尾部新建列 44 + 20 竖滚动条与余量）+ 详情 380；实测表格区 916 时网格 536、三列完整可见无横向溢出，915 时详情浮起、网格保持 915 原宽，侧栏开合跨过断点时不会短暂把三列表挤出横向滚动条。放大查看铺满整个表格区（含视图工具条），定位容器由调用方提供。
