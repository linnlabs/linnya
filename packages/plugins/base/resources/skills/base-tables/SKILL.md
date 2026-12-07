---
name: base-tables
description: 在 Linnya 项目中创建或编辑 .base 多维表格、选题库和台账，定义状态与多选标签，批量填行、修改格子、建立看板或画廊并核对结果。
metadata:
  author: linnya
  pluginId: base
  version: "1"
---

# 创建和编辑多维表格

1. **建空表。** 先用 `list_files` 确认项目中没有同名文件，再用 `write_file` 传 `{"locator":"workspace:/选题库.base","content":""}`。已有表直接读。在受管 Shell 运行 `linnya-base read structure 'workspace:/选题库.base'`，取 `result.tableId`、`revision`、`columns` 和 `views`。在同一次 Shell 调用里可以顺序运行多条命令；每次解析 JSON 回执，只有 `ok: true` 才能用它的 revision 执行下一步。所有表数据都用 `linnya-base` 写入。写操作的 Shell 需要 `requires_write_access: true`。
2. **建列。** 新表自带“标题”文本列和“表格”视图，从结构取其 ID。只有早期创建的零列表才需先建一个 `text` 列。把 `{"type":"status","name":"选题状态","options":[{"name":"待写","category":"todo","color":"gray"},{"name":"写作中","category":"doing","color":"blue"},{"name":"已发布","category":"done","color":"green"}]}` 写入当前会话目录的 `column.json`。运行 `linnya-base structure column-add TABLE REV --file conversation:/column.json`。下一列用成功回执的新 `revision`。多选列用 `type: "multi_select"` 和 `options: [{"name":"科技"},{"name":"财经"}]`，日期用 `date`，备注用 `text`。若本表没有该字段却返回 `name_conflict`，是工作区已有同名字段。改用带表名的名称（如「选题状态」），在确认要建独立字段后同时传 `allowSimilar: true`，并告知用户实际列名。沿用冲突原名加 `allowSimilar` 仍会失败。只遇 `similar_name` 时，确认字段独立即可保留原名，在建列命令末尾加 `--allow-similar`。完整规格可查 `linnya-base structure column-add --help`。
3. **填行。** 重读结构，从 `columns[].label` 找 `columnId`，从 `options[].name` 找 `id`。格子的键是字段 ID，状态的值是一个选项 ID，多标签的值是 ID 数组。把 `[{"op":"add","cells":{"标题字段ID":"候鸟观察","标签字段ID":["科技选项ID","生活选项ID"]}}]` 中的占位符换成真实 ID，写入 `rows.json`，运行 `linnya-base write batch TABLE --mode atomic --file conversation:/rows.json`。从 `result.receipts` 取各行的 `id` 和 `revision`。
4. **改值。** `read row TABLE ROW` 返回当前 `version`。单格用 `write set TABLE ROW VERSION FIELD JSON值`。一次改状态和领取人或多个标签，用上述批量命令，操作改为 `{"op":"set","rowId":"行ID","revision":1,"cells":{"状态字段ID":"写作中选项ID","领取者文本字段ID":"当前执行者名称"}}`，把 `1` 换成读到的版本。遇 `revision_conflict` 先重读评估，已有他人领取就停止。普通状态列可自由编辑；绑定状态角色的任务表返回 `task_action_required` 时使用 `base-tasks` 技能。
5. **视图与验收。** 只要求建表填行时，默认表格就能打开和读写，核对后即可交付。需要看板时，用 `structure view-add TABLE REV --file conversation:/view.json`，规格为 `{"id":"board","name":"进度","type":"kanban","filter":{"kind":"all","terms":[]},"group":{"columnId":"状态字段ID"},"order":{"hasSort":false,"sorts":[]},"rowHeight":36}`。`read rows TABLE [--view VIEW]` 核对实际值、`read groups` 核对分列数量。更多列类型、筛选、CSV 和撤回见 `linnya-base --help`。
