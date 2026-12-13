# Base 看板视图

本目录承载 `@plugin/base` 的看板视图界面块，与网格目录（[`../grid`](../grid/README.md)）平级，仅通过共用合同 `BaseRowWindowSource`（`groups`、`readWindow`、`writeCell`、`operations.moveBoardCard`、`operations.moveRows`、`subscribe`）读写数据，外观严格消费 `@linnya/renderer-ui` 的 `BOARD_CLASSES`。

## 关键不变量

1. **分列与空值列**：仅允许按 `select` 或 `status` 列分列；空值（`null`）单独成列并始终放在最左侧，随后按列选项定义顺序展示全部分列（含 0 卡片列）。
2. **列内虚拟滚动**：每列维护独立的分块 `RowWindowCache`，采用统一卡片槽位高度的算术窗口虚拟渲染，支持单列数千乃至上万张卡片流畅滚动。
3. **跨列改值与落位**：
   - 手动排序下跨列拖动优先调用原子接口 `source.operations.moveBoardCard`（携带 `expectedVersion` 与目标 `afterRowId`）一次提交分列值与位置；任一步失败时整张卡回到原列原位并给出明确提示，不再拆分两步提交。对话正领着的卡片拖出进行中时，先弹确认框；确认后同一次拖动带着宿主授权和结束选项（给原对话的通知、是否停答）提交，改值、结束领取与落位在后端一个事务里完成。
   - 视图存在显式排序或数据源未提供 `moveBoardCard` 时，跨列移动调用 `source.writeCell`；同列手动排序调用 `source.operations.moveRows`，排序生效时禁止同列拖序并说明原因。
4. **键盘可达性**：方向键在同列卡片及相邻非空列间移动焦点，回车打开记录详情（发出 `openRowDetail(rowId)`），卡片更多菜单与右键菜单提供与表格/画廊对齐的记录动作（「打开详情」「复制记录」「在下方新建记录」「移入回收站」）及“移到”子菜单（悬停或按右方向键展开，逐项列出当前分组以外的各分组，带分组色点）。
5. **配置事件**：修改「分组依据」或卡片展示字段时只向上发出 `update:groupColumnId` / `update:cardColumnIds`，不直接写视图持久化存储。
