# Base 看板视图

本目录承载 `@plugin/base` 的看板视图界面块，与网格目录（[`../grid`](../grid/README.md)）平级，仅通过共用合同 `BaseRowWindowSource`（`groups`、`readWindow`、`writeCell`、`operations.moveRows`、`subscribe`）读写数据，外观严格消费 `@linnya/renderer-ui` 的 `BOARD_CLASSES`。

## 关键不变量

1. **分列与空值列**：仅允许按 `select` 或 `status` 列分列；空值（`null`）单独成列并始终放在最左侧，随后按列选项定义顺序展示全部分列（含 0 卡片列）。
2. **列内虚拟滚动**：每列维护独立的分块 `RowWindowCache`，采用固定卡片槽位高度的算术窗口虚拟渲染，支持单列数千乃至上万张卡片流畅滚动。
3. **跨列改值与列内排序**：
   - 跨列拖动或通过卡片菜单「移到某列」均调用 `source.writeCell`（携带 `expectedVersion`）；遇 `version_conflict` 或失败时卡片回到原列并给出明确提示。
   - 列内顺序沿用视图 `sorts`；仅当视图无显式排序（手动顺序）时允许列内拖动调整顺序并调用 `source.operations.moveRows`，排序生效时禁止列内拖序并说明原因。
4. **键盘可达性**：方向键在同列卡片及相邻非空列间移动焦点，回车打开记录详情（发出 `openRowDetail(rowId)`），卡片更多菜单提供「移到某列」与「展开详情」。
5. **配置事件**：修改分列字段或卡片展示字段时只向上发出 `update:groupColumnId` / `update:cardColumnIds`，不直接写视图持久化存储。
