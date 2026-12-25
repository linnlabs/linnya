---
name: base-tables
description: 在 Linnya 项目中创建或编辑 .base 多维表格、选题库和台账，定义状态与多选标签，批量填行、修改单元格、建立看板或画廊并核对结果，或用脚本定时录入和更新表里的数据。
metadata:
  author: linnya
  pluginId: base
  version: "1"
---

# 创建和编辑多维表格

1. **建空表。** 先用 `list_files` 确认项目中没有同名文件，再用 `write_file` 传 `{"locator":"workspace:/选题库.base","content":""}`。已有表直接读。在受管 Shell 运行 `linnya-base read structure 'workspace:/选题库.base'`，取 `result.tableId`、`revision`、`columns` 和 `views`。在同一次 Shell 调用里可以顺序运行多条命令；每次解析 JSON 回执，只有 `ok: true` 才能用它的 revision 执行下一步。所有表数据都用 `linnya-base` 写入。写操作的 Shell 需要 `requires_write_access: true`。
2. **建列。** 新表自带“标题”文本列和“表格”视图，从结构取其 ID。只有早期创建的零列表才需先建一个 `text` 列。把 `{"type":"status","name":"状态","options":[{"name":"待写","category":"todo","color":"gray"},{"name":"写作中","category":"doing","color":"blue"},{"name":"已发布","category":"done","color":"green"}]}` 写入当前会话目录的 `column.json`。运行 `linnya-base structure column-add TABLE REV --file conversation:/column.json`，再建下一列时用成功回执的新 `revision`。要建好几列时，把规格写成数组放进同一个文件，一次调用全部建好，回执的 `columns` 按顺序给出各列 ID；任一列失败整批不建，按说明改那一列后用原 `revision` 重送。多选列可用 `{"type":"multi_select","name":"标签","options":[{"name":"科技"},{"name":"财经"}]}`，日期用 `date`，备注用 `text`。列名不能含“.”。不同普通表可各建“状态”和“标签”，分别使用各自结构里的字段和选项 ID。遇到 `name_conflict`，先读本表结构，复用符合需求的列或另选本表内的名称。遇到 `similar_name`，确认要保留两个近名列后再加 `--allow-similar`。完整规格可查 `linnya-base structure column-add --help`。
3. **填行。** 单元格的键直接用本表列名，单选、状态的值用选项名，多选用选项名数组，不必先换成 ID。把 `[{"op":"add","cells":{"标题":"候鸟观察","标签":["科技","生活"]}}]` 写入 `rows.json`，运行 `linnya-base write batch TABLE --mode atomic --file conversation:/rows.json`。从 `result.receipts` 取各行的 `id` 和 `revision`。列名或选项名对不上时，回执会列出现有的列或选项，照着改正后重送。
4. **改值。** `read row TABLE ROW` 返回当前 `version`。单行和分页读取默认都不返回逐格来源，需要核对谁写入时加 `--sources`；`read rows` 和 `read row` 的 `columnLabels` 给出字段 ID 对应的列名，选项格的选项名在 `presentation`。单格用 `write set TABLE ROW VERSION 列名 JSON值`。一次改多个单元格，用上述批量命令，操作改为 `{"op":"set","rowId":"行ID","revision":1,"cells":{"状态":"写作中","标签":["科技"]}}`，把 `1` 换成读到的版本。遇 `revision_conflict` 先重读评估。返回 `agent_edit_disabled` 时这一列被人设为不允许 Agent 编辑（`read structure` 的 `agentLockedColumns` 事先列出），去掉这一列重试并告诉用户哪一列要他来填，不要改名、删列或换一列绕过。
5. **视图与验收。** 只要求建表填行时，默认表格就能打开和读写，核对后即可交付。需要看板时，用 `structure view-add TABLE REV --file conversation:/view.json`，规格为 `{"id":"board","name":"进度","type":"kanban","filter":{"kind":"all","terms":[]},"group":{"columnId":"状态字段ID"},"order":{"hasSort":false,"sorts":[]},"rowHeight":36}`。`read rows TABLE [--view VIEW]` 核对实际值、`read groups` 核对分列数量。按当前视图汇总用 `read statistics TABLE --view VIEW`。

## 镜像外部台账

镜像表选普通“状态”列（`status`），Agent 可写全部状态，记录不进入待处理任务，也没有领取和验收限制。将编号列设为不允许重复，依次执行 `csv preview --match 编号` 和 `csv import --match 编号`。预检先核对 `userOverwrites`，导入后看 `changedCount`。实测 351 行共两次调用，逐格一致，重跑无变化。需要在表中领取、交付和验收时才使用任务列。

## 自动录入规则与批次提交

用 `linnya-base ingest` 为固定来源设置录入规则。先读表结构和已有规则。文件输入只接受当前对话里的文件，独立进程不能直接访问 `conversation:/`。不要把临时对话路径写进定时任务，也不要直接改数据库。定时运行请按下面的独立批次约定提交。

### 编写一次运行的录入脚本

脚本放在 `linnya schedules folder` 给出的文件夹里，只用随应用提供的 node 和标准库。启动一次就取一批数、提交、退出，不建循环，不存凭据，不打印环境变量。下面的骨架可以直接用，填两个 ID 和 `readRows`：

```js
const TARGET = { pluginId: 'base', targetId: '表ID', ruleId: '规则ID' };
// 由 Linnya 启动时才有。地址是完整的，原样使用。
const { LINNYA_DATA_ENTRY_URL: url, LINNYA_DATA_ENTRY_TOKEN: token } = process.env;

// 取完所有页再返回行数组，键用列名，例如 [{ 编号: '001', 库存: 0 }]。
// 请求失败、缺一页、缺必填字段都要 throw，不能返回一部分或空数组。
async function readRows() {}

async function send(body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...TARGET, ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  return response.ok ? response.json() : { status: 'rejected', message: `Linnya 返回 HTTP ${response.status}` };
}

try {
  const rows = await readRows();
  if (url) {
    const batchId = new Date().toISOString();
    let result = await send({ action: 'commit', batchId, rows }).catch(() => ({ status: 'unconfirmed' }));
    // 没收到答复不等于没写入：用原批次号查回执，不换号重发。
    if (result.status === 'unconfirmed') result = await send({ action: 'receipt', batchId });
    if (result.status !== 'committed') throw new Error(result.message ?? `批次 ${batchId} 没有得到确认`);
    console.log(`新增 ${result.createdCount} 行，更新 ${result.changedCount} 行，未变 ${result.unchangedCount} 行`);
  } else {
    console.log(JSON.stringify(rows)); // 自己运行时只输出整理好的行
  }
} catch (error) {
  console.error([error.message, error.cause?.message].filter(Boolean).join('：'));
  process.exitCode = 1;
}
```

- **先预览。** 自己运行 `node 脚本名.mjs`，把输出的行存成 `rows.json`，按下面第 2 步预览。核对目标和增改数量，`issuesTotal` 不为 0 时按说明改数据。草稿规则的 `canCommit` 始终为 false，`issuesTotal` 为 0 就只差启用规则。电脑上没有 `node` 时，直接启用规则再用 `run-now` 试跑，有一行不合格就整批不写，原因在 `runs` 里。
- **再定时。** 启用规则后运行 `linnya schedules create --name 名称 --cron "*/30 * * * *" --entry 脚本名.mjs`，时间、参数和时限见 `linnya schedules --help`。在对话里用 `run-now` 试跑一次，从 `runs` 的退出码和 `deliveries` 回执核对写进了哪一批、增改各几行。在 Linnya 外的终端里建的任务，用户启用后才能试跑。
- **行。** 只发匹配键和可写字段，值的写法和 `write add` 相同，日期写 `YYYY-MM-DD`，时刻带时区。省略的字段保留原值，`null` 清空，`0` 和 `false` 照写。来源明确说没有新数据时才提交空数组。例如更新已登记商品的库存，缺页或缺少库存值时报告失败，不用零填补。单批上限 10 MiB。
- **批次号。** 最多 180 字符，相同编号只能重送相同内容，重送时 `committed` 回执带 `replayed: true`，没有再写一遍。按编号更新时每次运行用时间就够。只追加（`insert_only`）时用来源的快照编号或数据日期，重跑才不会追加两遍。
- **不由 Linnya 启动的程序。** 从当前控制连接读取地址和令牌，向 `/api/v1/conversation-control/data-entry/{projectId}` 发送同样的请求，令牌放在 `x-linnya-cli-token` 请求头。`action` 还可以是 `preview`，返回增改数量、`issuesTotal` 和 `message`。

给用户核对实际提交、空数据、同号重送和错误退出。终端文字和退出码都不是表格回执，也不要把真实执行当作只读预览。

1. **保存草稿规则。** 将规则写入 `conversation:/rule.json`（含 `name`、`sourceId`、`mode`、`matchField`、`writableFields`，支持列名或字段 ID，插件持久化稳定字段 ID），运行 `linnya-base ingest rule-save TABLE --file conversation:/rule.json`。`mode` 可选 `insert_only`、`update_only`、`upsert`；`update_only` 可把 `matchField` 留在 `writableFields` 之外作为只读匹配列供多来源复用。首版同一列至多一个未解绑写入来源，写入列默认开启修改锁定。
2. **只读预览。** 草稿、已启用和已暂停规则都可用 `linnya-base ingest preview TABLE RULE --file conversation:/rows.json` 预检。文件支持行数组 `[...]` 或 `{"rows":[...]}`；省略键保留原值、`null` 清空、`0`/`false` 按真实值写入、`[]` 或 `{"rows":[]}` 表示显式无数据批次。预检不写入记录和回执。
3. **启用与原子提交。** 表里已有用户的数据时，先说明匹配方式、写入范围和会锁定的列，用户确认预览后再运行 `linnya-base ingest rule-enable TABLE RULE`，命令自己不会再问。用户已经要求自动更新、表又是你刚为这件事新建的，可以直接启用，做完告诉用户锁定了哪些列。启用后运行 `linnya-base ingest commit TABLE RULE --batch 批次号 --file conversation:/rows.json` 原子提交，数据与回执同事务落库，任一行失败整批回滚且不占用批次号。跨对话按原批次号原样重发返回原回执（`replayed: true`），改内容复用返回 `idempotency_conflict`。
4. **查询回执、暂停与解绑。** 用 `ingest rule-list` 查看规则与列锁定，用 `ingest batch-get` / `ingest batch-list` 查询已提交回执与来源信息。已启用规则锁定的列会拒绝普通直接写入（`source_column_locked`），不自动修改原有 `agentEditable` 或验收/任务权限。删除、改类型、删去选项、撤回这些列，或对锁定的任务状态列领取和交付，同样会被拒绝。暂停某来源用 `ingest source-pause TABLE SOURCE`（或 `ingest rule-pause TABLE RULE`），暂停不解除列上的修改锁定。解除锁定只能由用户做：单列在列设置中解锁，整个来源在“数据接入”中解绑。遇到 `source_column_locked` 或 `user_interface_required` 时保留原值，告诉用户是哪一列、哪个来源，请用户决定。`ingest source-unbind TABLE SOURCE` 只能清理从未启用的来源。
5. **修改已有规则。** 在 `rule.json` 里带上 `ruleId` 再运行 `rule-save`。只改名称不影响运行。改变 `mode`、匹配列或可写列后，已启用的规则会转为已暂停，回执的 `status` 为 `paused`，正在运行的定时脚本也会随之被拒。重新预览，经用户确认后再启用。

## 一条命令添加任务列

新表先用 `write_file` 创建内容为空的 `.base` 文件。用 `linnya-base read structure TABLE` 取得 `revision`（下文的 `REV`）和各列的 `taskRole`。将以下数组写入 `conversation:/columns.json`，再运行一次 `linnya-base structure column-add TABLE REV --file conversation:/columns.json`。

`[{"type":"task_status"},{"type":"task_assignee"},{"type":"task_priority"},{"type":"task_due"},{"type":"task_brief"},{"type":"task_inputs"},{"type":"task_outputs"},{"type":"task_prerequisites"},{"type":"task_acceptance"}]`

数组依次创建任务状态、负责人、优先级、截止日期、任务说明、依据、产出、前置任务和验收。每种最多一列，按需删去已有或不需要的项。仅任务状态是领取与交付所必需的。`name` 可改名，选项可省略。前置任务指向本表，依据、产出默认不限目标。验收列只记录用户通过或退回时的结论，Agent 退回不写验收列，重新交付后清空。

任务状态默认有待分诊、待办、进行中、待审核、已完成、已取消。待分诊（`triage`）不参与领取。已确认可以执行的任务登记时明确写入“待办”。要调整类别，用 `structure column-options` 提交完整选项数组，保留原选项的 `id`。已有列改为任务列时先 `read column-preview`，再 `structure column-confirm`。改为 `task_status` 至少需要一个 `todo` 类别的选项。收到 `task_status_missing_todo` 时，先将此列改为普通状态列（`status`），用 `structure column-options` 设置选项类别，再预览并确认改为 `task_status`。前置任务和验收仅可新建。改回普通类型会取消该列的任务用途。

**自己动手的任务一律用 `task claim` 和 `task submit`。** 直接写状态只用于同步、整理和纠正。状态列允许 Agent 编辑时，登记和更新均可选任意状态，包括进行中和待审核。别的对话领着时不能改状态（`already_claimed`）。本表有验收列时，仅用户可将任务改为已完成（`approval_required`），请交付后等人审核。任务新增不填状态时优先取待分诊选项，没有就取第一个待办选项。人复制和关联新建从第一个可领取的待办选项开始；Agent 复制和关联新建仍按登记规则落到待分诊选项。持有者在进行中类别内换选项保留领取，离开时结束领取。直接改状态不会代领、代交付，也不写验收结论。`result.strandedTasks` 的 `doing` 和 `review` 分别提示进行中无人领取和待审核无交付的行数。`write set-column` 的 `strandedTasks` 与 `result` 同层。提示时命令仍成功，退出码为 0。协作流程见 `base-tasks` 技能。

向用户汇报建表、建列、填行或改值的结果时，表 ID、行 ID 和 revision 只取自这一轮读到的 `ok: true` 回执；命令没执行或失败时如实说还没做成，不要凭推测给出这些值。

## 在 Linnya 外的终端里操作（外部 Agent）

用源码仓库启动时先用 `node --version` 确认 Node.js `>=24.18.0 <25`。`pnpm -s linnya:cli` 启动失败但没有输出时去掉 `-s` 看原因。安装版自带运行环境。

上面的步骤按 Linnya 内置 Agent 的受管 Shell 写。从终端用 `linnya` 命令操作时，按下面改写，命令和失败码不变：

- **命令。** 每条 `linnya-base 子命令 参数…` 改成 `linnya tools call plugin_cli --project 项目ID --omit-args --args-json '{"plugin_id":"base","argv":["read","structure","workspace:/选题库.base"]}'`。`argv` 是 `linnya-base` 后面的各个参数，一项一个字符串；参数里本身带 JSON（例如 `--create-types`）时，把整个参数对象写进一个 JSON 文件，改用 `--args-file 文件路径`，省去 Shell 转义。`--omit-args` 让输出不再回显参数和附带文件的全文。建空表照样用 `tools call write_file`。
- **读回执。** 先看外层 `ok`。成功时 `linnya-base` 的 JSON 回执是 `tool.payload.data.stdout` 这个字符串，要再解析一次，再看它的 `ok`；插件命令失败时外层 `ok: false`，退出码不为 0，插件回执在 `tool.payload.error`。
- **文件。** 受管 Shell 里写进会话目录的 `column.json`、`rows.json`、CSV，外部 Agent 写成本机文件，用 `--input-file 绝对路径` 带上：Linnya 先把它放到会话目录的 `conversation:/inputs/<文件名>`，`argv` 里的 `--file` 就写这个地址。一次调用带一个文件。相对路径按 `linnya` 进程的工作目录解析，不一定是你的 Shell 目录；读不到时报错会写出解析后的完整路径，改用绝对路径即可。
- **会话续用。** 只给 `--project` 时，同一调用方 30 分钟内用过、此刻空闲的工具会话会被续用，回执里 `conversation_reused` 为 `true`，之前放进 `conversation:/inputs/` 的文件还在。隔了 30 分钟以上、那段会话正忙或加了 `--new-session` 时会开新会话，新会话里找不到之前的文件（`READ_FILE_NOT_FOUND`）。要接着用同一批文件，传 `--conversation` 加上回执里的 `conversation_id`，或者重新用 `--input-file` 带上。
- **定时脚本。** `linnya schedules 子命令 … --project 项目ID` 在终端直接运行，不用套 `tools call`，结果在 stdout。你新建的任务，以及改过运行内容的任务，都要等用户在“定时任务”里启用，启用后才能 `run-now`。所以启用前先预览脚本整理出的行，`rows.json` 用 `--input-file` 带上。设好后告诉用户任务名、运行什么和时间，不要反复重试。
- **一次建多列。** 数据来自表格文件时，不要逐列 `column-add`：把数据存成 CSV（第一行是列名），先 `csv preview TABLE --file conversation:/inputs/文件名.csv --create-types '{"篇幅":"number","标签":"multi_select","截稿":"date","优先":"select"}'`，核对 `columns[].type` 和 `issues`（最多 20 个问题，`issuesTotal` 是总数，`issuesTruncated` 为真时还有未列出的问题）；再 `csv import TABLE --file 同一地址 --revision 预检revision --key 幂等键 --create 篇幅 --create 标签 --create 截稿 --create 优先 --create-types 同一份JSON`，一次调用就建好这些列并写入全部行。多选格写 JSON 名称数组，如 `["科技","生活"]`；选项从文件值收集。

按需查看 `linnya-base <命令> --help`：

- `write duplicate` 复制一行；`write set-column` 给多行设同一值，带每行版本，任一冲突整批回滚。
- `structure view-update` 可保存日期分组粒度和相对日期筛选（如本周）；`structure view-reorder` 接收全表视图 ID 的新顺序。
- `structure column-format` 设置数字格式或文字换行，`structure column-display` 设置单选或状态列的外观。两者都保留单元格原值。
- `structure column-unique TABLE FIELD 布局revision on|off` 设置本表的“不允许重复”。`read structure` 里 `unique: true` 表示已开。可选普通文字、数字、网址、电话、邮箱、日期和时刻。空值不占用，复制行时留空。`duplicate_values` 时用 `duplicates.count` 和 `samples` 找出重复行，请用户核对再开启。写入或恢复碰到 `unique_conflict` 时先看已有行 ID 和标题或 `conflicts` 的行列，别关闭约束绕过。CSV 先预检，确认可以跳过时用 `--skip-invalid`。
- 按编号同步用 `write upsert TABLE --key 编号 --file conversation:/inputs/rows.json --idempotency-key 本次编号`，文件是一行格值或这样的数组。唯一列忽略首尾空白和全半角，区分大小写（邮箱除外），时刻比较同一瞬间。未开启唯一的列只允许普通文本，原文精确匹配。多条命中先核对 `rowIds`。CSV 预检和导入都加 `--match 编号`，导入的 `--key` 仍填幂等键。
- 要知道每行什么时候建、谁最近改过，加系统列 `created_time`（创建时间）、`modified_time`（修改时间）、`modified_by`（修改人），不要自己建日期列手填。它们和 `autonumber`（自动编号）一样由系统写，已有行建列时就有值；写入和清空都会被拒绝，不能与其他类型互相转换，CSV 导入时跳过。找最近改过的行，按 `modified_time` 排序，或在视图的 `relativeDates` 里用它。
- `csv preview` 核对表头映射，`csv import` 沿用同一选择。`write link-new` 一次建好目标行和关联。关联已有项目文档则用 `write set` 提交完整的关系值，目标使用文档 ID。一列要同时关联文档和记录（例如依据既有章纲又有人物卡）时，建列规格写 `anyTarget: true`，不要拆成两列：任务只能把一列绑定为依据。
- 文件列（`file`）只记本机文件或文件夹在哪，不复制文件：值写绝对路径，多个用字符串数组，例如 `["/Users/me/合同/报价单.pdf"]`；相对路径和 `~` 开头的路径会被拒收。写进去的路径显示为“等你确认”，用户在这台电脑上确认后才去查文件在不在；Agent 不能打开这些文件，也读不到文件内容。项目里的文档用关系列，不要写成文件路径。
