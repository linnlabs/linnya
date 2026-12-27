import { asksForLinnyaCommandHelp } from '@app/schemas/linnya-commands';
import {
  SEMANTIC_OPTION_CATEGORIES,
  SEMANTIC_OPTION_COLORS,
} from '@app/schemas/semantic-field-values';
import { BASE_COLUMN_TYPE_IDS } from '../../../shared/definitions/columnTypes';
import {
  BASE_AFFIX_MAX_LENGTH,
  BASE_AUTONUMBER_DIGITS_RANGE,
  BASE_CURRENCY_CODES,
  BASE_DECIMAL_PLACES_RANGE,
  BASE_RATING_MAX_RANGE,
} from '../../../shared/definitions/columnOperations';

const statusSync =
  '执行任务时请使用 task claim 领取、task submit 交付。直接写状态仅用于同步、整理和纠正，不产生领取、交付或验收记录。' +
  '状态列允许 Agent 编辑时，新增和更新均可指定状态。其他对话已领取的任务不可修改状态（already_claimed）。待审核的任务不能靠改格离开：通过由用户决定，要重做用 task return 写明原因。有验收列时仅用户可写已完成（approval_required）。' +
  '进行中无人领取或待审核没有交付时，成功回执的 result.strandedTasks 分别给出 doing、review 行数和 message，退出码为 0。';

const field = `FIELD 可用字段 ID 或列名，有同名列时用字段 ID。文件内的字段引用使用 ID。`;
const locked = `read structure 的 agentLockedColumns 列出禁止 Agent 编辑的列。setting 表示用户关闭权限，acceptance 表示验收列。写值、改名、改类型、改选项、改格式、删除、撤回均返回 agent_edit_disabled（带 fieldId）。sourceLockedColumns 列出当前由已启用自动录入规则锁定的列，普通直接写入、删除、改类型、删去选项、撤回和任务命令均返回 source_column_locked（带列名及解锁提示）。请由用户在列设置中解锁，不要改名、另建列或解绑来源绕过。新增和复制时请留空。`;
const taskDefaults = `新增时省略任务状态优先取首个待分诊选项，没有时取首个待办选项。如需立即执行，请明确写入“待办”。进行中类别内换选项保留领取，离开该类别时结束领取。
其他对话已领取的记录仅可修改任务说明和普通列（否则返回 already_claimed）。同一对话也须由领取的执行线操作。`;
const counts = `createdCount 是新增行数。按列匹配时，matchedCount 是匹配到已有记录的行数，updatedCount 是通过检查的匹配行数，changedCount 是其中实际改动的行数。相同值保留来源。userOverwritesTotal 是覆盖用户修改的格数，userOverwrites 给出前 20 格的行号、matchValue 和列名，userOverwritesTruncated 表示是否截断。`;
const issues = `issues 给出前 20 个问题的行号、列和原因，issuesTotal 是问题总数，issuesTruncated 表示是否截断。conflictCount 按冲突行计数，需用户确认完成的行单列为 approvalRequiredCount。`;
const csvOptions = `预检和导入都加 --match 列，按普通文本列原文或唯一列的比较规则匹配，未命中就新增，唯一命中才更新。留空的格会清空旧值，未映射的列保持原样。
表头默认按目标表的列名匹配。要改映已匹配列或指定异名列，预检和导入都传 --fields '{"CSV表头":"目标字段ID"}'，把目标 ID 设为 null 会跳过该表头，其余列仍按名称匹配。
--create-types '{"数量":"number","标签":"multi_select"}' 可为未知表头指定 text、number、date、select、multi_select。选项从文件值收集，多选用 JSON 名称数组。--create 仍可新建文本列。写进百分比列的 CSV 列里，带 % 的单元格按百分数读；预检的 columns[].plainPercentCells 大于 0 表示有不带 % 的数，导入前必须用 --percent-plain '{"占比":"percent"}' 指定按百分数（25 即 25%），或用 "fraction" 指定按小数（0.25 即 25%），不指定会拒绝导入。
默认有问题就停止。预检和导入都可加 --skip-invalid。其他对话已领取时跳过受保护的格，需要用户确认完成时跳过状态格，其他变更照写。skippedCells 列出跳过的格。只剩受保护的变更、格式错误或违反列权限时整行跳过，见 skipped。指定匹配列时两份清单均带 matchValue。`;
const taskOrder = `列出符合当前执行者的待办。先按指派，再按优先选项顺序、到期日、行 ID。前置未完成、产出文档正在使用、已领取的任务均不会入选。具名 Agent 指派按宿主提供的当前 Agent ID 匹配，外部终端使用外部执行者身份。`;
const taskFields = `每条任务带 title、statusName、priorityName（选项显示名），roles 保留原值（选项 ID）。标题超过 200 字、说明超过 300 字截断，全文用 read row。`;
const handoffKey = `幂等键按对话保存，本对话另一个 Agent 用过的键返回 idempotency_conflict。版本过期先重新读取，重送原请求须沿用原键、版本和内容。`;
const owner = `子 Agent 领取后只有它能交付或释放，主 Agent 和其他子 Agent 会收到 not_claimant。原领取被撤销后返回 claim_revoked。`;
const claimData = `成功回执的 inputs、outputs 列出依据和产出：文档带 title、locator（workspace:/ 地址，可直接 read_file），表记录带 title、所在 table 和按列名的 fields，单元格内容超过 1000 字截断，完整内容用 read row。
退回意见和留言者分别见 returnNote、returnNoteAuthorLabel。`;
const userOnly = `此操作仅限界面用户执行，命令行返回 user_interface_required。`;
const viewDefault = `省略 --view 使用第一个视图，无视图时按手动顺序取所有绑定列。`;
const rowData = `read rows 与 read row 的原值见 cells（按字段 ID），columnLabels 给出各字段 ID 的列名；选项、关系、执行者等与原值不同的显示文字见 presentation。逐个读取关系目标用该单元格的 relationItems（kind、id、title），标题可能含顿号，不可拆分 text 还原目标。
read rows 和 read row 默认不带每个单元格的来源，加 --sources 才带。sources 按所读字段列出当前来源：user、带 runId 的 run、带批次与模型的 generation，null 表示没有可读来源。来源可带宿主写入的 Unix 毫秒 writtenAt；旧来源可没有时刻。`;
const dateGroup = `日期/日期时间列的 group.dateUnit 可设 day、week、month；组键分别为本地 YYYY-MM-DD、ISO 周 YYYY-Www（周一起算）、YYYY-MM，空值用 null。`;
const groupKey = `--group-key 传返回的原始 JSON 键，例如 '"open"'、42 或 null。`;
const names = `列名不能含“.”（reserved_name）。创建与改名遇到相似名称时返回 similar_name，说明末尾列出相近的已有列名；确认不是同一列后可用 allowSimilar:true 或 --allow-similar。
read structure 的 columns[].label 是显示名，columnId 用于读写。不同普通表可以各建“状态”和“标签”。同一专属标签内已有同名字段时返回 name_conflict，读取本表结构后复用或另取列名。allowSimilar 仅允许近似名称。普通标签和旧全局字段仍按工作区名称判重。`;
const types = `列类型有 ${BASE_COLUMN_TYPE_IDS.join('/')}。`;
const retype = `整列影响覆盖整个工作区。先 read column-preview，看 result.affected、cleared 和当前项目的 samples；确认后将原 result 对象保存到 preview.json，再用 result.expectedLayoutRevision、相同 FIELD 和目标类型运行 column-confirm。遇到 preview_stale 必须重新预览并确认新影响。改成 relation 时必须二选一：--target-table 写本项目目标表的节点 ID，只能关联那张表的记录；--any-target 不限目标，可关联项目文档和任意表的记录。任务依据和产出默认不限目标，已有关系保留原目标。非关系列不可指定目标。原有的文字不会自动匹配成目标表的记录，按预览的 cleared 清空。
改型接受 task_status、task_assignee、task_priority、task_due、task_brief、task_inputs、task_outputs。task_prerequisites 和 task_acceptance 仅可新建（task_column_create_only）。改为任务状态需至少一个 todo 类别的选项，否则预览和确认均返回 task_status_missing_todo。请先改为 status，用 column-options 为选项设置类别，再改为 task_status。指定普通类型可取消用途，同存储保留已有值。改为任务状态后请核对 result.strandedTasks。`;
const claimed = `有任务被领取时不可更改或删除任务状态列。task_status_claimed 返回 claimedCount，说明列出前五条已领取任务的标题和行 ID。`;
const undo = `改名、删除、选项修改、改型返回 changeId，可在原表传当前布局 revision 撤回。`;
const viewSettings = `三种视图分别保存 filter、order 和 findText。表格工具条可设置行高和分组；看板用 group 指定分列字段，画廊用 group 组织卡片。三个视图分别保存 collapsedGroupKeys；更换分组字段或日期粒度会清空旧折叠键。
列宽最小 64，行高 36/56/88/128（低、中、高、超高）。frozenColumnCount 是固定在左侧的可见列数，传正整数，默认 1，最多固定当前可见列。布局类型 grid/kanban/gallery。画廊 coverColumnId 传图片列 ID，建视图时省略自动取首个图片列，传 null 关闭封面。卡片字段使用本视图的 visibleColumns；新建时省略它会选标题和最多三个正文字段，显式传入可选更多。group 可写 {"columnId":"stage","order":"desc"}，支持标量或多选的原值键；order 可选 asc（默认）、desc、count（记录数从多到少），单选、多选和状态按选项顺序，空值始终最后。隐藏列从 visibleColumns 移除。手动排序用 {"hasSort":false,"sorts":[]}。sorts 最多三个不同标量列，方向 asc/desc，空值始终最后。filter 的 kind 为 all 或 any，terms 可有一层子组，例如 {"kind":"any","terms":[{"fieldId":"price","kind":"between","min":20,"max":80}]}。
日期与时刻列可在根或一层子组的 relativeDates 里保存相对条件，例如 {"kind":"all","terms":[],"relativeDates":[{"fieldId":"deadline","period":"next_days","days":7}]}。period 可选 today、this_week、this_month、overdue、next_days、past_days；后两种必须传正整数 days。以查询开始的本地时刻为准，周一起算，翻页沿用首窗时刻。日期滚动范围含今天共 N 天；时刻滚动范围从当前时刻向前或向后 N 个日历日。
所有列支持 empty/not_empty。文本、网址、电话、邮箱支持 equals/not_equals/contains/not_contains，颜色支持 contains/not_contains；数字、货币、百分比（按小数，0.25 即 25%）、评分、自动编号（按号码）、日期、时刻（含创建时间、修改时间）支持 equals/not_equals/gt/lt/between。以上单值条件使用 value。勾选用 checked（false 含空）或 equals（false 不含空）。单选、状态支持 equals；这两类和多选均支持 any_of/none_of 并传 optionIds 数组。关系用 references 并传 target:{kind,id}；执行者（含修改人）用 actor_is 并传 actor:{kind,id}，用户的 id 固定为 local，external 仅传 kind。图片只支持空值判断。文件支持 contains（按文件名找）；按第一个文件的文件名排序，不能分组。周期支持 gt/lt（value 为下次时刻的 Unix 毫秒）与 due（asOf 为 Unix 毫秒；保存的视图在查询开始时取当前时刻）。周期可排序，空时刻排最后。关系可分组，--group-key 原样传回组键；目标不可用时键为 {"kind":"unavailable"}。创建时间、修改时间可排序，不能分组。多选、颜色不能排序，执行者与附件不能排序或分组。`;
const cells = `cells.json 示例：{"供应商":"甲","报价":12.5,"阶段":"待审"}。键用字段 ID 或本表列名，列名重名时须用 ID。数字与布尔值使用 JSON 原类型，文本使用双引号，null 清空单元格。单选和状态用选项名或 ID，多选用名称或 ID 列表；未找到名称时回执列出现有选项。日期用 YYYY-MM-DD，时刻带时区，如 2027-01-01T09:00:00+08:00 或以 Z 结尾。货币写数字，也认 "¥1,234.50"；百分比写小数 0.25 或带百分号的 "25%"；评分写 0 到上限的整数，也认 "4/5"；电话写文字；邮箱须有 @ 和带点的域名；颜色写 "#1F6FEB"、"#abc" 或 "rgb(31,111,235)"，几种颜色用逗号分开或写成数组，不支持带透明度的色值。自动编号、创建时间、修改时间、修改人是只读的系统列，写入和清空都会被拒绝（invalid_cell）。read rows 的 presentation 给出 "1234.50 CNY"、"25%"、"4/5"、"HT-0012" 这类显示文字。
关系列用 {"kind":"relation","targets":[{"kind":"document","id":"目标ID"}]}（亦可引用 record）；图片用 {"kind":"assets","assetIds":["图片ID"],"selectedAssetId":null}；文件列写本机绝对路径，多个用字符串数组，例如 ["/Users/me/合同/报价单.pdf"]，不支持相对路径和以 ~ 开头的路径，写入后在界面上显示“待确认”，Agent 不可打开或读取这些文件；执行者（负责人）写 "用户" 或 "外部 Agent"，具名 Agent 写 {"kind":"actor","actor":{"kind":"agent","id":"default"}}，default 是默认 Agent；周期用 {"kind":"schedule","schedule":{"kind":"daily","time":"09:00"},"nextAt":null}，亦支持 weekdays、weekly（weekdays 为升序 1–7）、monthly（day 为 1–28 或 last），不重复时 schedule 为 null。亦支持 once、hourly、cron 时间表；有效性与最短间隔由宿主检验。宿主计算 nextAt，读回的是保存后的时刻。附件须是本项目已登记的资产，agent ID 须已注册。`;
const restore = `delete 将行移入回收站；恢复时用 read row 返回的当前版本。要一起恢复多行，用 write batch --mode atomic 传 1–500 个 {"op":"restore","rowId":"行ID","revision":回收后的版本}。任一行版本过期时整批不写。命令行写入不进入界面撤销栈。`;

/** 用法只登记一次。总览、分组、参数错误和单命令详情都按命令名索引，不再从正文里猜章节。 */
function command(usage: string, ...rules: string[]) {
  const [group, action] = usage.split(' ');
  return { group, action, usage, rules };
}
const commands = [
  command(
    `read structure TABLE`,
    `建空表先用宿主 write_file，参数 {"locator":"workspace:/选题库.base","content":""}。新表已有“标题”文本列与“表格”视图，用 read structure 取 ID。已有表直接读取。`,
    `columns[].type 是显示类型，taskRole 表示任务用途。任务状态选项的 triage 表示待分诊，Agent 不领取。验收列的 acceptance 包含 passedId 和 rejectedId。`,
    `列按首视图可见顺序排列，隐藏列附在末尾。无视图时按绑定顺序排列。`,
    locked
  ),
  command(`read view TABLE VIEW`, `read view 返回视图配置、失效引用和表 revision。`, dateGroup),
  command(
    `read rows TABLE [--view VIEW] [--group-key JSON] [--start 0 | --cursor TOKEN] [--limit 50] [--sources]`,
    viewDefault,
    `下一页原样传回 nextCursor，null 是末页。更改表、筛选或排序后从行号重新读。`,
    groupKey,
    rowData
  ),
  command(
    `read row TABLE ROW [--sources]`,
    `返回 positionKey 和 inTrash，也可按 ID 读回收行。活动任务的 taskNotes 包含交接说明、交付说明和审核意见，authorLabel 为留言者。`,
    rowData
  ),
  command(
    `read statistics TABLE [--view VIEW]`,
    viewDefault,
    `返回筛选后的 count 和各字段 filled、unfilled；数字、货币、百分比、评分列的 numeric 含 sum、average、min、max（百分比按存储的小数计）。view-update 的 statistics 对象按字段 ID 指定一个指标，传空对象清除。`
  ),
  command(
    `read groups TABLE [--view VIEW]`,
    viewDefault,
    `groups 按视图 group.order 的顺序返回当前分组列的 groups 与 version；多选行可以属于多个组。文字组的 key 不分大小写，label 是原文。`,
    dateGroup,
    groupKey
  ),
  command(
    `read find TABLE 搜索文字 [--view VIEW] [--field FIELD ...] [--group-key JSON] [--start 0] [--limit 50]`,
    viewDefault,
    field,
    groupKey,
    `find 默认在可见的文本、网址、电话、邮箱、颜色列中查子串，重复 --field 可指定查找列（列名或字段 ID）；indices 为当前视图或组内从零起的行号；matches 按同一顺序给每个命中的 index、rowId、行 version 和标题（超过 200 字截断）。用最后命中序号加一作为下一页的 --start，少于 limit 个即末页。比较 version，水位变化时从头查。`
  ),
  command(
    `read backlinks TABLE [ROW]`,
    `返回引用目标行的来源记录 ID 和 fieldId。省略 ROW 查引用表文档的来源。fieldLabel 为来源列名，source 给出可打开的项目、表和行。`
  ),
  command(
    `read generation-stale TABLE FIELD [--view VIEW] [--offset 0] [--limit 100]`,
    field,
    `AI 列配置在 read structure 的 columns[].generation。用 read row TABLE ROW --sources 读取结果和 sources；read generation-stale 每页扫描 1–500 行，使用 nextOffset 续查，返回 inputsChanged 和 settingsChanged。命令行可准备输入列，生成结果列只读。开始或重试生成必须由人在表格界面确认，命令行会收到 user_interface_required。`
  ),
  command(`read column-tags TABLE`, `查询可用标签。旧绑定首次管理时用 --tag 指定所属标签。`),
  command(
    `read column-preview TABLE FIELD 目标列类型 [--tag 标签ID]`,
    field,
    types,
    retype,
    claimed
  ),
  command(
    `structure column-add TABLE 布局revision --file column.json [--allow-similar]`,
    `column.json 是一列的规格对象，回执给 columnId、changeId 和新 revision（新建列的 changeId 为空）；要一次建多列，写成 1–100 个规格的数组，整批在一次事务里建完、只升一次 revision，回执的 columns 按文件顺序给出每列的 columnId 和 name。任一列失败整批不建，说明以“第 N 列「名称」”开头，改那一项后用原 revision 整批重送。同批新列不可互相引用（位置锚点、生成依据），如需引用请分批创建。--allow-similar 对整批生效。`,
    `column.json 示例：{"viewId":"quotes","type":"status","name":"阶段","options":[{"name":"待办","category":"todo","color":"blue"}]}。select、multi_select 和 status 新建时至少提供一个选项。表有专属标签时直接建列，旧表已有唯一字段标签时自动沿用。归属未定的旧表在规格中写 tagId，可用 read column-tags 查询。关系列规格写 targetTableId（本项目目标表节点 ID），或写 anyTarget:true 建不限目标的关系列，同一单元格可同时关联项目文档和任意表的记录（适合任务的依据：章纲文档加人物卡记录）。省略 viewId 用首视图。货币、百分比、评分、自动编号可在规格里带 settings，写法同 column-format；自动编号建列时已有行按创建时间编号，例如 {"type":"autonumber","name":"合同号","settings":{"prefix":"HT-","digits":4}}，新建 created_time（创建时间）、modified_time（修改时间）、modified_by（修改人）同样会给已有行补值，之后由系统维护，前两种可带 dateFormat、timeFormat。修改时间和修改人只在行内容真的变化时更新，移动、领取、删除、恢复和列设置改动不算。这四种系统列不可与其他类型互相转换，也不能设唯一或作为任务列。placement 可写 {"anchorColumnId":"字段ID","side":"left"} 或 right；其余视图在末尾追加。`,
    types,
    names,
    `一条命令添加全部任务列时，column.json 写入 [{"type":"task_status"},{"type":"task_assignee"},{"type":"task_priority"},{"type":"task_due"},{"type":"task_brief"},{"type":"task_inputs"},{"type":"task_outputs"},{"type":"task_prerequisites"},{"type":"task_acceptance"}]。`,
    `依次为任务状态、负责人、优先级、截止日期、任务说明、依据、产出、前置任务和验收。每种最多一列（duplicate_task_column），可省略 name 和 options。默认状态为待分诊、待办、进行中、待审核、已完成、已取消。前置任务指向本表，依据和产出默认不限目标。Agent 可创建空验收列，用户通过或退回时分别写入通过或未通过，重新交付时清空。验收列的 options 只能是两个名称，依次表示通过、未通过；省略时名为通过、未通过。`
  ),
  command(
    `structure column-duplicate TABLE FIELD 布局revision VIEW [--tag 标签ID] [--allow-similar]`,
    field,
    `复制字段定义、格式、生成设置与所有活动行的值，返回可整体撤回的 changeId。自动编号列的副本不照抄号码，按表里现在的行序从 1 重新编号。目标视图在来源列右侧插入，其他视图末尾追加；不会触发生成。任务列的副本为普通列。`,
    names
  ),
  command(
    `structure column-format TABLE FIELD 布局revision --file format.json`,
    field,
    `完整替换列的显示设置，传 {} 恢复默认，键不属于该列类型时整份拒绝。数字可设 decimalPlaces（${BASE_DECIMAL_PLACES_RANGE.min}–${BASE_DECIMAL_PLACES_RANGE.max}）、useGrouping、abbreviate（大数缩写，界面按语言写万/亿或 K/M/B，命令行读出仍是完整数字）、prefix、suffix（前后缀各最多 ${BASE_AFFIX_MAX_LENGTH} 字，自动编号的 prefix 同此）；文字可设 multiline；货币可设 currency（${BASE_CURRENCY_CODES.join('/')}，默认 CNY）、decimalPlaces（默认按币种，日元、韩元 0 位，其余 2 位）与 useGrouping（默认 true）；百分比可设 decimalPlaces 与 percentDisplay（number/bar）；评分可设 ratingMax（${BASE_RATING_MAX_RANGE.min}–${BASE_RATING_MAX_RANGE.max}，默认 ${BASE_RATING_MAX_RANGE.default}，调低时已有的超限分数原样保留、界面按数字显示）与 ratingIcon（star/dot）；自动编号可设 prefix 与 digits（补零位数 ${BASE_AUTONUMBER_DIGITS_RANGE.min}–${BASE_AUTONUMBER_DIGITS_RANGE.max}，1 即不补零）；日期可设 dateFormat（standard/slash/long/us/eu/relative，默认 standard 即 YYYY-MM-DD）；日期时间、创建时间、修改时间可设 dateFormat 与 timeFormat（24h/12h）；网址可设 urlDisplay（full/domain）；颜色可设 colorDisplay（swatch_text/swatch）；周期可设 recurrenceDisplay（rule/next）。这些都只改界面显示，数据、筛选、排序、read 读出的值及 CSV 原值不变。`,
    locked
  ),
  command(
    `structure column-unique TABLE FIELD 布局revision on|off [--tag 标签ID]`,
    field,
    `文字、数字、网址、电话、邮箱、日期、时刻可设不允许重复，默认关闭。开启后 read structure 的 columns[].unique 为 true。按本表活动行比较，忽略首尾空白和全半角，只有邮箱忽略大小写，时刻按同一瞬间比较。空值不占用，复制行留空。已有重复返回 duplicate_values 和 duplicates.count、samples；类型不支持返回 unique_unsupported；被锁的列返回 agent_edit_disabled。写入和恢复冲突返回 unique_conflict，先检查已有行或批次 conflicts 指出的行列。CSV 先预检，--skip-invalid 可跳过冲突行。`
  ),
  command(
    `structure column-display TABLE FIELD 布局revision symbol_text|tag`,
    field,
    `设置本表单选、多选或状态列的图形加文字或标签外观，read structure 读取 choiceDisplay。`,
    locked
  ),
  command(
    `structure column-rename TABLE FIELD 布局revision 新名 [--tag 标签ID] [--allow-similar]`,
    field,
    names,
    undo,
    locked
  ),
  command(
    `structure column-delete TABLE FIELD 布局revision [--tag 标签ID]`,
    field,
    `删除使各视图的对应条件失效，read rows 的 invalidReferences 说明被跳过的筛选、排序及分组。`,
    claimed,
    undo,
    locked
  ),
  command(
    `structure column-options TABLE FIELD 布局revision --file options.json [--tag 标签ID]`,
    field,
    `options.json 是完整的有序选项数组。保留选项必须带原 id（从 read structure 的 columns[].options 读取）；新项省略 id，移除一项也会清掉共享对象中相应的选择。任务状态另支持 triage（待分诊，Agent 不领取）。通用类别 ${SEMANTIC_OPTION_CATEGORIES.join('/')}；颜色 ${SEMANTIC_OPTION_COLORS.join('/')}。已有选项省略类别或颜色表示保留，null 表示清除。`,
    undo,
    locked
  ),
  command(
    `structure column-confirm TABLE FIELD 布局revision 目标列类型 --file preview.json [--tag 标签ID] [--target-table 目标表ID | --any-target]`,
    field,
    types,
    retype,
    claimed,
    undo,
    locked
  ),
  command(
    `structure column-undo TABLE 布局revision changeId`,
    undo,
    `撤回时已有同类任务列则恢复为普通列，回执带 skippedTaskRole 和 message。`,
    claimed,
    locked
  ),
  command(`structure column-access TABLE FIELD 布局revision allow|deny`, field, userOnly),
  command(`structure column-ingest-lock TABLE FIELD 布局revision lock|unlock`, field, userOnly),
  command(
    `structure view-add TABLE 布局revision --file view.json`,
    `view.json 示例：{"id":"quotes","name":"报价","type":"grid","visibleColumns":[{"columnId":"price","width":160}],"filter":{"kind":"all","terms":[{"fieldId":"vendor","kind":"equals","value":"甲"}]},"order":{"hasSort":true,"sorts":[{"columnId":"price","direction":"desc"}]},"group":null,"rowHeight":36}`,
    viewSettings
  ),
  command(
    `structure view-update TABLE VIEW 布局revision (--file patch.json | --auto-cover)`,
    `patch.json 只写修改项，例如 {"name":"待复核","rowHeight":56}。--auto-cover 恢复画廊自动选封面。`,
    viewSettings
  ),
  command(
    `structure view-reorder TABLE 布局revision --file order.json`,
    `文件中按新顺序列出全表视图 ID 的 JSON 数组，与拖动页签保存的顺序一致。`
  ),
  command(
    `structure view-delete TABLE VIEW 布局revision`,
    `删除指定视图，返回新的布局 revision 和剩余视图列表。`
  ),
  command(
    `write add TABLE --file cells.json`,
    cells,
    locked,
    statusSync,
    taskDefaults
  ),
  command(`write set TABLE ROW 行version FIELD JSON值`, field, cells, locked, statusSync),
  command(
    `write set-column TABLE FIELD --file changes.json`,
    field,
    `文件含 rows（1–500 个 {rowId,expectedVersion}）和 value。多选提交完整的选项名或 ID 数组；版本冲突时整批未写，rowId 指明冲突行。write set-column 保留 result 逐行数组，任务提示 strandedTasks 与 result 同层。`,
    locked,
    statusSync
  ),
  command(
    `write upsert TABLE --key 列 --file rows.json [--idempotency-key 键]`,
    `文件是一行格值（键用字段 ID 或列名，有同名列时用字段 ID）或多行格值数组。按开启不允许重复的列查唯一键，未开启时只按普通文本列原文精确匹配，未命中就新增，命中一条就更新，命中多条返回 ambiguous_match 和 rowIds。空白值与输入中重复的值都会拒绝，整批不写。幂等键按表和对话保存，重试带原键和原内容。文件示例为 [{"编号":"001","标题":"校对"}]。`,
    issues,
    counts,
    statusSync
  ),
  command(
    `write link-new TABLE ROW 行version FIELD TARGET_TABLE "新行标题"`,
    field,
    `在关系列接受的目标表创建一行，并追加到来源单元格已有的关联。两个表都可用节点 ID 或 workspace:/ 路径。回执中的 targetRowId 是新行，version 属于来源行。revision_conflict 时两表都没写，先重读来源行。关联已有项目文档用 write set，提交要保留的完整 targets 数组。`
  ),
  command(
    `write duplicate TABLE ROW 行version`,
    `在源行之后创建副本（相邻位置无间隙时追加表尾），返回新 rowId、version。任务副本回到待办，唯一列和不允许 Agent 编辑的列留空。`
  ),
  command(`write delete TABLE ROW 行version`, restore),
  command(`write restore TABLE ROW 行version`, restore),
  command(
    `write move TABLE ROW 行version 新位置键`,
    `位置键为非空字符串，按字节顺序排列，同键按行 ID 排。移动只更改手动行序，不改变显式排序视图的排序规则。`
  ),
  command(
    `write batch TABLE --file rows.json [--mode auto|atomic|chunked]`,
    `write batch 的 rows.json 是操作数组，op 可选 add、set、delete、restore、move，例如 [{"op":"add","cells":{"price":12}},{"op":"add","cells":{"price":8}}]。已有行可写 {"op":"set","rowId":"行ID","revision":1,"cells":{"price":10}}、{"op":"delete","rowId":"行ID","revision":1} 或 {"op":"move","rowId":"行ID","revision":1,"positionKey":"0000000005"}。新增默认追加，也可指定 positionKey。位置键为非空字符串，按字节顺序排列，同键按行 ID 排。`,
    `有唯一约束的表跨段整批提交或撤回。其他表的 auto 在 1–500 项时整批提交，超过 500 项分批。atomic 超过 500 项会拒绝整批。chunked 每批最多 50 项，批间至少 5 毫秒。一批中任一项失败整批回滚；分批失败保留前面已提交的批次。失败回执的 committed 为已提交项数，failedIndex 和 firstUncommitted 从 0 起算。firstUncommitted 为数字时，修正后从该下标重送。若为 null，先核对结果；宿主未确认这一批的提交状态。版本冲突先重读行。移动只更新行序，回执中的行内容版本可保持原值。单批成功回执按文件顺序返回 ID 和版本，大批量返回计数，可按视图读回。`,
    cells,
    locked,
    statusSync,
    taskDefaults
  ),
  command(
    `csv preview TABLE [--match 列] --file rows.csv [--fields JSON] [--create-types JSON] [--percent-plain JSON] [--skip-invalid]`,
    `预检返回按名称匹配的字段及前 20 行，sample 单元格内容超过 200 字截断。`,
    csvOptions,
    issues,
    counts,
    statusSync,
    taskDefaults
  ),
  command(
    `csv import TABLE [--match 列] --file rows.csv --revision 预检revision --key 原幂等键 [--create 未匹配列名 ...] [--fields JSON] [--create-types JSON] [--percent-plain JSON] [--skip-invalid] [--view VIEW]`,
    `--key 是导入幂等键。导入失败用相同文件、选择和键续写，回执的 committed 是数据行数，created 按 CSV 行号（含表头计）列出这次调用新写的行 ID；续写时只列这次写入的行。超过 500 行时 created 只给首尾各 10 行，另给 createdTotal 与省略数 createdOmitted，中间的行用 read rows 按行序读。从外部终端导入时，单次请求有大小上限（linnya doctor 的 limits.max_request_bytes），超限时把 CSV 按行切成几份，每份带表头、各用一个幂等键导入。`,
    csvOptions,
    issues,
    counts,
    statusSync,
    taskDefaults
  ),
  command(
    `csv export TABLE [--view VIEW]`,
    viewDefault,
    `按视图筛选、排序和可见列导出至会话中新文件，读取 result.file。附件只导出名称，关系按唯一标题匹配。`
  ),
  command(`task list TABLE [--view VIEW]`, taskOrder, taskFields),
  command(
    `task next TABLE [--view VIEW]`,
    `取第一条。没有可领的任务时 next 返回 {task:null, reason, blocked, inProgress, inReview}：reason 说明待分诊、受前置任务、指派或产出限制以及进行中、待审核的任务数量，blocked 按失败码给数量和一条示例。这时不要轮询等待，结束本轮并把原因告诉用户。截断处给出带表和行 ID 的补读命令。`,
    taskOrder,
    taskFields
  ),
  command(`task mine`, `mine 返回当前可信对话正在处理的行、最后活动时间。`, taskFields),
  command(
    `task waiting`,
    `waiting 返回本项目等用户处理的任务：待审核，以及退回给用户的待办。进行中却无人领取的行不在其中，由 Agent 核实进度。普通表没有任务结果。交付说明和留言者见 submissionNote、submissionNoteAuthorLabel。`,
    taskFields
  ),
  command(
    `task claim TABLE ROW 行version 幂等键`,
    `添加任务状态列（task_status）后即可领取和交付。claim 需要待办、可用产出和已完成的前置；失败码 already_claimed、assignee_mismatch、prerequisites_incomplete、output_busy、not_claimable（任务待分诊，暂不可领取）；prerequisites_incomplete、output_busy 的说明给出相关行的标题、ID 和当前状态。前置任务列不能包含本行自己，写入时返回 self_prerequisite。`,
    claimData,
    `上次交接说明及留言者分别见 releaseNote、releaseNoteAuthorLabel。`,
    handoffKey
  ),
  command(
    `task release TABLE ROW 行version 幂等键 ["交接说明"]`,
    `release 由原对话释放，状态回到领取前的那个待办选项，保留指派。可附一句交接说明，下次领取时从 releaseNote 读取。无人领取时不可释放（not_claimed），进行中但无人领取时先核实外部进度，需要在这里接手时由人或获准编辑状态列的 Agent 改回待办。留言者见 authorLabel。`,
    owner,
    handoffKey
  ),
  command(
    `task submit TABLE ROW 行version 幂等键 "交付说明"`,
    `submit 需要同一对话仍拥有进行中任务；失败码 not_claimant 或 claim_revoked；收到 revision_conflict 时请使用 read row 核对最新内容后再交付。交付说明必填，留言者见 authorLabel。重新交付会清空验收列。`,
    owner,
    handoffKey
  ),
  command(
    `task takeover TABLE ROW 行version 幂等键`,
    `子 Agent 中途结束或卡住时，主 Agent 可接手。takeover 只能由主 Agent 调用（否则 main_agent_required），任务已在主 Agent 手上时返回 not_held_by_subagent。`,
    claimData,
    handoffKey
  ),
  command(
    `task return TABLE ROW 行version 幂等键 "退回意见"`,
    `Agent 可将待审核任务退回待办，必须填写意见。意见与用户退回保存在同一份审核记录中，Agent 退回不写验收列。回执的 authorLabel 为留言者。下次领取可读到 returnNote 和 returnNoteAuthorLabel。重试须沿用原键、版本和意见。`
  ),
  command(`task approve TABLE ROW 行version 幂等键`, userOnly),
  command(`task reclaim TABLE ROW 行version 幂等键`, userOnly),
  command(`task cancel TABLE ROW 行version 幂等键`, userOnly),
  command(
    `ingest rule-save TABLE --file rule.json`,
    `在本表保存命名自动录入规则，默认新建为草稿（draft），持久化稳定字段 ID。rule.json 示例：{"name":"订单同步","sourceId":"erp","sourceLabel":"ERP 同步","mode":"upsert","matchField":"订单号","writableFields":["订单号","金额","备注"]}。`,
    `mode 可选 insert_only（仅新增）、update_only（仅更新）、upsert（新增或更新）。matchField 与 writableFields 均支持字段 ID 或列名，有同名列时用字段 ID。update_only 模式下 matchField 不必放入 writableFields，作为只读匹配列供多来源复用；upsert 与带匹配列的 insert_only 须将 matchField 放入 writableFields。`,
    `系统列、AI 生成列与验收列不可设为可写列。首版同一列至多绑定一个未解绑写入来源，冲突返回 column_source_conflict。写入列默认开启修改锁定，草稿阶段可用 columnLocks 指定初始值，例如 "columnLocks":{"备注":false} 不锁备注列。启用后只有用户能在列设置中解锁，暂停不解除锁定。`,
    `传 ruleId 更新已有规则。已启用的规则改变 mode、匹配列或可写列后转为 paused，须重新预览，经用户确认后再启用。移出仍锁定的列返回 user_interface_required，请用户先解锁该列。`
  ),
  command(
    `ingest rule-list TABLE [--source SOURCE] [--include-unbound]`,
    `列出本表的自动录入规则、稳定字段 ID、当前列名、规则状态（draft/enabled/paused/unbound）与各列锁定状态。`
  ),
  command(
    `ingest rule-enable TABLE RULE`,
    `启用草稿或已暂停规则。RULE 支持规则 ID 或本表唯一规则名。启用前会按当前表结构重验字段与来源占用，启用后已锁定的可写列立即对普通直接写入生效。`
  ),
  command(
    `ingest rule-pause TABLE RULE`,
    `暂停单条已启用规则，暂停后不可提交批次，仍保留修改锁定。`
  ),
  command(
    `ingest source-pause TABLE SOURCE`,
    `按来源暂停本表上该来源的全部已启用规则，暂停其写入，保留列归属与修改锁定。`
  ),
  command(
    `ingest source-unbind TABLE SOURCE`,
    `清理从未启用的来源，释放列归属。来源有已启用或已暂停的规则时返回 user_interface_required，须由用户在“数据接入”中解绑。历史批次回执保留可查。`
  ),
  command(
    `ingest preview TABLE RULE --file rows.json`,
    `只读预览草稿、已启用或已暂停规则的写入计划，不写入记录和回执。规则没启用时 canCommit 总是 false，issuesTotal 为 0 就只差启用。文件支持 JSON 行数组（[...]）或 {"rows":[...]}，空数组与 {"rows":[]} 为显式无数据批次，空对象 {} 会拒绝。`,
    `完整区分省略键（保留原值）、null/空串（清空原值）、0/false（有效值）与显式无数据。越界列返回 column_not_allowed，仍执行 agentEditable、验收与任务规则。`,
    issues,
    counts
  ),
  command(
    `ingest commit TABLE RULE --batch BATCH_ID --file rows.json`,
    `仅更新商品库存时，用文本编号匹配，保留前导零，只传编号和库存。核对所有分页后一次提交，缺页不要提交，零库存按 0 写入，不传采购备注。结果不明先用 ingest batch-get 查原批次。`,
    `经已启用规则原子提交一批数据，草稿返回 rule_not_enabled，已暂停返回 rule_paused，已解绑返回 rule_unbound。不开放删除行或修改表结构。`,
    `按（表、来源、规则、批次号）跨对话去重：不同对话原样重发返回原回执（replayed: true），改内容复用同一批次号返回 idempotency_conflict。数据与回执在同一工作区事务提交，任一行失败整批回滚且不占用批次号。`,
    `显式通过已启用规则提交时不受该来源列锁限制，仍遵守原列 agentEditable、验收、任务领取与唯一约束。`,
    issues,
    counts
  ),
  command(
    `ingest batch-get TABLE RULE BATCH_ID`,
    `查询指定规则下某批次的已持久化回执与自动化来源信息（provenance）。RULE 支持规则 ID 或规则名（含已解绑规则的唯一名称）。`
  ),
  command(
    `ingest batch-list TABLE [--rule RULE] [--source SOURCE] [--limit 20]`,
    `按提交时间倒序列出本表的已持久化批次回执，默认最多返回 20 条（1–200）。`
  ),
];

const groups = [...new Set(commands.map(entry => entry.group))];

export function commandUsage(argv: readonly string[]) {
  return commands.find(entry => entry.group === argv[0] && entry.action === argv[1])?.usage;
}
/**
 * 参数之前先认命令名：在问用法就给帮助，名字不对就说有哪些可选。
 * 返回 undefined 表示名字对、也不是在问用法；各组的参数解析因此不用再各写一遍“没有这条命令”。
 */
export function answerFromUsage(
  argv: readonly string[]
): { readonly help: string } | { readonly unknown: string } | undefined {
  const asksHelp = !argv.length || asksForLinnyaCommandHelp(argv);
  const [group, action] = asksHelp ? argv.filter(word => !['help', '--help', '-h'].includes(word)) : argv;
  if (group === undefined) return { help: overview(commands) };
  const entries = commands.filter(entry => entry.group === group);
  if (!entries.length) return { unknown: `没有 ${group} 这组命令。可用：${groups.join('、')}。` };
  if (action === undefined && asksHelp) return { help: overview(entries) };
  const entry = entries.find(candidate => candidate.action === action);
  if (!entry)
    return {
      unknown: `${action === undefined ? `${group} 后面要写具体命令` : `没有 ${group} ${action} 这条命令`}。${group} 有：${entries.map(candidate => candidate.action).join('、')}。`,
    };
  return asksHelp ? { help: [`linnya base ${entry.usage}`, ...entry.rules].join('\n') + '\n' } : undefined;
}
function overview(entries: readonly (typeof commands)[number][]) {
  return [
    'linnya base — 在当前项目操作多维表格',
    '运行 linnya base <组> <命令> --help 查看该命令的规则和示例。',
    'TABLE 用节点 ID 或 workspace:/ 路径。--file 写文件路径，对话里从会话目录算起，外部终端里是本机文件。先用 read structure 获取布局 revision，用 read row 获取行 version。成功读取 result，失败查看 code 和 message。',
    ...entries.map(entry => entry.usage),
  ].join('\n') + '\n';
}
