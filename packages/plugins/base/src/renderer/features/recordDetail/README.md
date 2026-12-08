# Base 记录详情面板

本目录承载 `@plugin/base` 独立的右侧记录详情界面块，与网格目录（[`../grid`](../grid/README.md)）平级，仅通过共用合同 `BaseRowWindowSource` 读写记录与反查引用，不持有任务或页面编排规则。

## 目录结构

| 目录 / 文件 | 职责 |
| --- | --- |
| [`definitions/recordDetailTypes.ts`](./definitions/recordDetailTypes.ts) | 字段条目、反向引用条目与视图内导航状态类型 |
| [`definitions/recordDetailMessages.ts`](./definitions/recordDetailMessages.ts) | 详情面板本地文案键（`base.detail.*`）与中英文默认值表 |
| [`functions/recordDetailFields.ts`](./functions/recordDetailFields.ts) | 合并可见列与隐藏列（去重）、拆分顶部标题列与正文列、解析反查字段名 |
| [`orchestration/useRecordDetail.ts`](./orchestration/useRecordDetail.ts) | 读取当前记录全部列（含隐藏列）、按当前视图顺序切换上下条、经 `source.readBacklinks` 读取被引用列表，以及复用网格 `useGridEditController` 执行就地编辑与版本冲突处理 |
| [`ui/BaseRecordDetailPanel.vue`](./ui/BaseRecordDetailPanel.vue) | 基于 `@linnya/renderer-ui` `DETAIL_PANE_CLASSES` 的详情栏根组件 |
| [`ui/BaseRecordDetailFieldRow.vue`](./ui/BaseRecordDetailFieldRow.vue) | 单列字段项（12px 列类型图标与字段名在上、字段值在下），直接复用网格的 `GridCellEditorRegistry`、`BaseGridCellDisplay` 与 `BaseGridCellEditor`，并支持悬停/聚焦来源徽标 |
| [`ui/BaseRecordDetailPopover.vue`](./ui/BaseRecordDetailPopover.vue) | 复用网格 `BaseGridChoiceAndDateEditor` 与 `BaseGridStructuredEditor`（含 `RecurrenceFields`）的锚定浮层 |
| [`styles/baseRecordDetail.css`](./styles/baseRecordDetail.css) | 栏宽、字段单列排布、隐藏字段折叠按钮左对齐与内联来源徽标样式（不覆写或复制 `.linnya-ui-detail-pane*`） |

## 关键不变量

1. **同一套显示与编辑器**：所有 13 种列类型均通过 `GridCellEditorRegistry`、`BaseGridCellDisplay`、`BaseGridCellEditor`、`BaseGridChoiceAndDateEditor` 与 `BaseGridStructuredEditor` 呈现和编辑，不另建第二套编辑器。
2. **完整列与隐藏列**：标题列固定在顶部，其余可见字段以单列“字段名（带 12px 类型图标）在上、值在下”排布；隐藏字段默认折叠到底部“N 个隐藏字段”按钮下，按需展开查看与编辑；“被引用”区块紧随字段区末尾。
3. **外观、快捷键与浮层栈**：容器结构严格绑定 `@linnya/renderer-ui` 的 `DETAIL_PANE_CLASSES`；关闭快捷键通过 `useEscapeLayer` 接入共享浮层栈——正在编辑字段时按 `Esc` 只取消字段编辑，非编辑态按 `Esc` 关闭面板并调用 `restoreFocus`（或回退到打开前的网格单元格）归还焦点；上一条 / 下一条记录支持面板内 `K` / `J` 与文档内 `Alt+ArrowUp` / `Alt+ArrowDown`（编辑或模态浮层打开时不拦截），展开/收起整页支持 `Cmd/Ctrl+Enter`。
4. **数据源隔离**：只通过 `BaseRowWindowSource`（`locate`、`count`、`readWindow`、`writeCell`、`readBacklinks`、`subscribe`）工作；编辑当前记录期间收到的远端变更推迟到提交或取消后再刷新，守住草稿与版本冲突语义。
