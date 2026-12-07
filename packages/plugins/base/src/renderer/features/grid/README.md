# Base 多维表格网格

本目录承载 `@plugin/base` 的虚拟化网格，消费共用合同 `BaseRowWindowSource`（来自 `@plugin/base/shared`），不直接接触数据库、IPC 或宿主内部域。

## 目录结构

| 目录 / 文件 | 职责 |
| --- | --- |
| [`definitions/`](./definitions) | 网格公开类型与按 `BaseColumnTypeId` 索引的列显示/编辑登记表接口 |
| [`functions/rowPositionMapping.ts`](./functions/rowPositionMapping.ts) | 固定三档行高（36 / 56 / 88）下的算术行窗口计算、超长表物理高度比例映射、近处 1:1 滚轮增量与键盘步进 |
| [`functions/rowWindowCache.ts`](./functions/rowWindowCache.ts) | 分块窗口缓存（默认每块 200 行）、同块合并请求、块数与单元预算上限淘汰、按滚动方向预取与世代丢弃 |
| [`functions/columnLayout.ts`](./functions/columnLayout.ts) | 首列标题左冻结、行尾操作列右冻结、可见列投影集合与单侧遮挡细线计算 |
| [`functions/gridSelection.ts`](./functions/gridSelection.ts) | 基于稳定 `rowId` / `columnId` 的活动格、跨窗口矩形选区与键盘导航规则 |
| [`functions/cellEditors.ts`](./functions/cellEditors.ts) | 文本与数字样例列编辑器登记项、草稿生命周期状态机与输入法组合保护 |
| [`orchestration/`](./orchestration) | 按职责拆分的编排模块：滚动与窗口（`useGridViewportScroll`、`useRowWindowController`、`measureRuntimeScrollCap`）、列布局（`useGridColumnLayout`）、选区与键盘（`useGridSelectionAndKeyboard`）、编辑写回（`useGridEditController`）以及薄入口组合器 `useGridRuntime` |
| [`ui/`](./ui) | 薄壳 `BaseGrid.vue` 与 `BaseGridCellEditor.vue` |
| [`styles/baseGrid.css`](./styles/baseGrid.css) | 消费 `@linnya/renderer-ui` 语义与刻度令牌的网格样式 |

## 关键不变量

1. **行方向不建位置表**：单视图内行高统一，可见行号由逻辑滚动偏移按算术直接求得；当逻辑总高度超过运行时滚动高度上限时，原生滚动条按比例覆盖首中尾，滚轮与键盘仍按 1:1 逻辑像素逐行推进，每行通过相对当前物理滚动位置的偏移绘制，避免压缩取整跳行。
2. **列方向虚拟化与投影**：中间滚动列由 `@tanstack/vue-virtual` 虚拟化；窗口读取只请求冻结首列与当前虚拟窗口中的列，横向滚出新列时按块增量补取并合并。
3. **选区与草稿独立于 DOM**：活动格、跨窗口选区与就地编辑草稿均按稳定的 `rowId` + `columnId` 保存在外层状态中；虚拟滚动卸载行 DOM 时不丢选区、不丢草稿。
4. **输入法与列类型登记表**：组合输入期间阻止 `Enter`、`Tab` 与 `Escape` 触发提交或取消；单元格展示与编辑行为统一经 `GridCellEditorRegistry` 查表解析，不向网格核心散落列类型分支。
