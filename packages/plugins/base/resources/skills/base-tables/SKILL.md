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
2. **建列。** 新表自带“标题”文本列和“表格”视图，从结构取其 ID。只有早期创建的零列表才需先建一个 `text` 列。把 `{"type":"status","name":"状态","options":[{"name":"待写","category":"todo","color":"gray"},{"name":"写作中","category":"doing","color":"blue"},{"name":"已发布","category":"done","color":"green"}]}` 写入当前会话目录的 `column.json`。运行 `linnya-base structure column-add TABLE REV --file conversation:/column.json`。下一列用成功回执的新 `revision`。多选列可用 `{"type":"multi_select","name":"标签","options":[{"name":"科技"},{"name":"财经"}]}`，日期用 `date`，备注用 `text`。不同普通表可各建“状态”和“标签”，分别使用各自结构里的字段和选项 ID。遇到 `name_conflict`，先读本表结构，复用符合需求的列或另选本表内的名称。遇到 `similar_name`，确认要保留两个近名列后再加 `--allow-similar`。完整规格可查 `linnya-base structure column-add --help`。
3. **填行。** 格子的键直接用本表列名，单选、状态的值用选项名，多选用选项名数组，不必先换成 ID。把 `[{"op":"add","cells":{"标题":"候鸟观察","标签":["科技","生活"]}}]` 写入 `rows.json`，运行 `linnya-base write batch TABLE --mode atomic --file conversation:/rows.json`。从 `result.receipts` 取各行的 `id` 和 `revision`。列名或选项名对不上时，回执会列出现有的列或选项，照着改正后重送。
4. **改值。** `read row TABLE ROW` 返回当前 `version`；`read rows` 和 `read row` 的 `columnLabels` 给出字段 ID 对应的列名，选项格的选项名在 `presentation`。单格用 `write set TABLE ROW VERSION 列名 JSON值`。一次改状态和领取人或多个标签，用上述批量命令，操作改为 `{"op":"set","rowId":"行ID","revision":1,"cells":{"状态":"写作中","领取者":"当前执行者名称"}}`，把 `1` 换成读到的版本。遇 `revision_conflict` 先重读评估，已有他人领取就停止。普通状态列可自由编辑；绑定状态角色的任务表返回 `task_action_required` 时使用 `base-tasks` 技能。
5. **视图与验收。** 只要求建表填行时，默认表格就能打开和读写，核对后即可交付。需要看板时，用 `structure view-add TABLE REV --file conversation:/view.json`，规格为 `{"id":"board","name":"进度","type":"kanban","filter":{"kind":"all","terms":[]},"group":{"columnId":"状态字段ID"},"order":{"hasSort":false,"sorts":[]},"rowHeight":36}`。`read rows TABLE [--view VIEW]` 核对实际值、`read groups` 核对分列数量。按当前视图汇总用 `read statistics TABLE --view VIEW`。

向用户汇报建表、建列、填行或改值的结果时，表 ID、行 ID 和 revision 只取自这一轮读到的 `ok: true` 回执；命令没执行或失败时如实说还没做成，不要凭推测给出这些值。

按需查看 `linnya-base <命令> --help`：

- `write duplicate` 复制一行；`write set-column` 给多行设同一值，带每行版本，任一冲突整批回滚。
- `structure view-update` 可保存日期分组粒度和相对日期筛选（如本周）；`structure view-reorder` 接收全表视图 ID 的新顺序。
- `structure column-format` 设置数字格式或文字换行，`structure column-display` 设置单选或状态列的外观。两者都保留格子原值。
- `csv preview` 核对表头映射，`csv import` 沿用同一选择。`write link-new` 一次建好目标行和关联。关联已有项目文档则用 `write set` 提交完整的关系值，目标使用文档 ID。一列要同时关联文档和记录（例如依据既有章纲又有人物卡）时，建列规格写 `anyTarget: true`，不要拆成两列：任务只能把一列绑定为依据。
- 文件列（`file`）只记本机文件或文件夹在哪，不复制文件：值写绝对路径，多个用字符串数组，例如 `["/Users/me/合同/报价单.pdf"]`；相对路径和 `~` 开头的路径会被拒收。写进去的路径显示为“等你确认”，用户在这台电脑上确认后才去查文件在不在；Agent 不能打开这些文件，也读不到文件内容。项目里的文档用关系列，不要写成文件路径。
