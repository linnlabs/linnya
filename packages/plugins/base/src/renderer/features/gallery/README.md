# Base 画廊视图

本目录承载 `@plugin/base` 的卡片网格画廊视图，与网格目录（[`../grid`](../grid/README.md)）平级，仅通过共用合同 `BaseRowWindowSource`（`count`、`readWindow`、`subscribe`）窗口化读取记录。

## 关键不变量

1. **主图与占位**：以指定图片列的封面图（优先 `selectedAssetId`，否则第一张）作为卡片主图；未设置封面或无图片时展示统一样式的占位区域。
2. **十万行窗口化虚拟滚动**：采用按行分块的算术窗口计算（不建位置表，超浏览器物理高度上限时自动比例映射）并复用 `RowWindowCache` 按块拉取与方向预取，只渲染当前视口卡片。
3. **复用显示登记表与打开详情**：卡片下方标题与可配置列直接复用网格的 `GridCellEditorRegistry` 与 `BaseGridCellDisplay`；点击卡片或键盘回车发出 `openRowDetail(rowId)` 打开记录详情。
4. **纯配置事件**：切换封面图片列或勾选卡片展示字段时只发出 `update:coverColumnId` / `update:cardColumnIds`，不直接写视图持久化存储。
