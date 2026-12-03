---
name: canvas
description: Read, edit, arrange, inspect and render Linnya .canvas documents through the managed Canvas CLI. Use for free canvas, card diagrams, mindmaps, project overviews and canvas editing.
metadata:
  author: linnya
  pluginId: canvas
  version: "1"
---

# Canvas

这是 Linnya 自由画布，**不是 JSON Canvas**。当前内容是逐元素事实，不能用 write_file/edit_file 覆盖 .canvas 投影。

## 入口与权限

- 只使用既有 read_file、write_file、shell、process、skill；没有 Canvas 专属模型工具。
- 使用 `linnya-canvas`；它是当前 App 受管 Shell 的插件命令，不是普通终端的连接入口。
- 创建输入文件及 apply、arrange、render 的 shell 调用必须设置 `requires_write_access: true`。
- 查询使用 `workspace:/目录/文件.canvas`。操作 JSON、图片输入使用相对于本次对话初始物理工作目录的路径或 `conversation:/`；不接受绝对物理路径。
- `write_file`只写Workspace文档，不创建会话物理文件。Workspace与Shell工作目录不自动同步，不能把虚拟路径当作已存在的输入文件。
- 不传数据库路径、项目ID、对话ID、批准标志、任意输出目录。身份与权限由 Host 提供。
- Shell 控制首行 `command_control.terminal` 的 `outcome=exited`、`exitCode=0` 只表示进程正常退出；还须完整读取 CLI JSON 判断操作结果，8 为 Canvas 参数或业务错误。completed 不等于业务成功，管道最后一个进程退出0也可能掩盖前段CLI失败。
- stdout 只有 JSON。长命令若返回 process handle，用 process 等待；不要重复发新写请求。
- apply、arrange及其dry-run的完整JSON响应是逐项判断与修正的依据。不要先用管道过滤stdout；需要摘要时先保留完整响应，再解释结果。失败响应也要保留，不能只记录成功回执。

## 从外部命令行调用

本节只适用于不在 Linnya 里、经 `linnya tools call plugin_cli` 操作画布的外部 Agent；Linnya 自己的 Agent 照上文用 Shell。

- 子命令、参数和 JSON 结果与 `linnya-canvas` 完全相同，参数写成 `{"plugin_id":"canvas","argv":[...]}`。不调用 Linnya 的模型。
- 新建画布用 `write_file` 写一个新的 `.canvas` 路径；已有画布只能经 apply/arrange 修改。
- 操作数组写成本机文件，加 `--input-file batch.json`：它先被写到 `conversation:/inputs/batch.json`，argv 里用 `--ops-file conversation:/inputs/batch.json` 引用。没有 Shell 与 `requires_write_access`，写入权限取这次运行的权限档位。
- render 的图像在 CLI 回执的 `conversation_files` 里给出本机路径，直接打开查看。
- 你的改动在画布里标为“你的名称 · CLI”的改动组，用户可整组或逐卡撤回；pending 同样要等用户在画布里点允许，不能自行批准。

## 推荐流程

1. read_file 读取画布概览；或 `linnya-canvas read workspace:/讨论.canvas`。
2. 全文修改前用 `show <画布路径> <cN>` 读取目标卡，记住其 revision。大画布概览会截断正文。
3. 用 shell 在默认的本次对话物理工作目录创建 UTF-8 JSON 操作数组，按当前终端支持的写文件语法保存，再调用 apply。输入路径始终从该初始目录解析；若 shell 已 `cd` 到子目录，`--ops-file` 仍须包含从初始目录开始的子目录前缀，例如 `batches/action-001.json`，也可写 `conversation:/batches/action-001.json`。每批最多500个原始动作。
4. 批量新增、排布或使用不熟悉的动作时，先 dry-run 并检查完整响应；通过后 apply 提交同一份文件，arrange 沿用同一组参数。修改载荷或参数后重新预检，避免把旧预测用于新的操作。
5. 检查每项 applied/skipped 与原因。被锁定、正在编辑或字段版本过期的内容会保留。
6. 必要时 check 检查重叠、交叉与离群（分区包着自己的成员不算重叠）；render 查看真实画面。不要把启发提示当成事实错误。

接着之前的画布继续时，先用 `changes <画布路径> --after <上次 read 的提交序号>`（或 `--since "年-月-日 时:分"`）看此后谁新增、修改、删除了什么，再决定是否重读全图；`complete: false` 表示更早的记录已裁剪，改用 read。read 与 show 的每张卡都带最后修改来源（用户或 Agent）与时间，用户改过的内容不要当成自己写的直接覆盖。

支持读图的模型在完成画布创建、编辑或排布任务前，应 render 并用 read_file 查看最终状态；仅生成图片不等于看过图片。用户拒绝写入后也要据实际保留的画面核对结果，不能把待确认方案当成已完成。无法读图时说明这一限制，不声称已做视觉检查。

依据文档建图时，结论须忠于所连来源；推断和假设明确标出，不把相关性改写成因果或首要原因。批量卡片各自承担不同信息，不用仅改编号的重复句或空占位凑节点。

基于来源续写或写对白时，遵守既定角色关系、当时已知信息和事件先后；可以创作不冲突的草稿细节，不把后续事件写成已经发生。任务要求当前或截至某日的联网现状时，核对该时点的真实覆盖范围，区分发布时间、事实生效时间与查阅时间；历史公告、计划或示例不能直接当作目标时点的完整覆盖证据。覆盖缺口继续检索，确实无法补齐则明确说明未完成。

## 写入

`linnya-canvas apply workspace:/讨论.canvas --ops-file batch.json --request-id action-001`

- 每个逻辑写动作使用新的 request-id；响应丢失的重试复用原ID与原始数组。
- 不同ID的相同新增内容会创建不同卡，程序不会按正文猜重复。
- 若输出经过管道筛选或响应丢失，用`receipt <画布路径> <原request-id>`只读查询原始回执；不要换新ID再写一次来猜是否成功。提交回执保留逐项结果，不能用当前画面代替；查不到回执也不能证明原请求未尝试或未失败。
- 每张画布保留最近1000条未固定终态回执，待确认及仍被未结束组引用的结果另行保留。超出窗口后查询可能返回null；先读取当前内容确认原动作结果，不要盲目重发旧新增或追加。
- `--dry-run` 校验、真实测高并给出预测，不写入；正式ID与位置以提交回执为准。
- 新卡用 `$name` 临时ref互相引用，提交后用回执refs取得真实cN/eN。不要猜下一个ID。
- 操作判别字段是op，update/delete/disconnect用id指定已有对象；其余字段按[操作与示例](references/operations.md)和[可解析数组](references/examples.json)填写，不套用其他画布API的action/target字段。
- 文字写Markdown；只选颜色white/red/orange/yellow/green/cyan/purple；不写坐标、字体或色值。
- 新增只找空位，不挪动既有卡。near/after/in用于附近定位，side可right/left/top/bottom。
- 分区是带标题的底区，用来把一类卡圈在一起：`{"op":"add","type":"section","title":"预算","members":["c2","c5"]}` 围着已有卡建区，卡不挪位；不带members则建空区。新卡放进分区用add的`section`（分区cN或本批ref），已有卡用update的`section`（cN；null移出），只给归属时程序替它在区内找空位。分区改名用update的`title`。
- 卡片可挂工作区标签（与文档的 #标签 同一套）：add/update 的`tags`是标签名数组（update 整体替换，`[]`清除，最多12个），`status`是一个标签名，显示为卡片右上角的状态角标（update 用 null 清除）。只能用已有标签；没有时先用`linnya schema`看有哪些，确实需要再`linnya schema add-tag 名称`新建，不要为同义词另建。按标签找卡用`find <画布路径> --tag 名称`、`--status 名称`，可与文字同用。
- 分区只有一层，分区不能放进分区；分区会自动长大包住成员，但不会推开相邻分区。apply/arrange的diagnostics出现`section_overlap`时，按提示用arrange的scope只列全部分区ID整理分区：成员随分区整体移动，区内摆放与分区大小不变。删除分区只删底区，成员留在原位。分区归属**不是树父子**，树父子通过connect表达；连线不属于任何分区。
- update必须带show读到的revision；text替换全文，append只追加新Markdown块并保留原节点。
- 修改已有线的label/direction/lineStyle/linePattern同样用update，保留原eN和端点；direction可none/forward/both，lineStyle可curve/straight，linePattern可solid/dashed。样式后写生效，标签仍按读取版本保护；不要为改样式断开重连。
- 文档卡用type=document及document=workspace:路径，不接受text字段，显示内容来自真实来源；文字结论另建文字卡。图片卡用type=image及file=会话文件。
- 行内图片可引用会话文件；远程图先下载到会话目录。CLI不自行联网。
- 文档引用用标准Markdown链接，例如`[资料](workspace:/资料.md)`；提交时转换成稳定身份。
- 读取后引用目标改名、移动或同路径被替换会拒绝旧写；重新show后重试。
- 含失效/越界引用的全文替换不能无损完成，会明确拒绝；可append，或先在界面处理引用。
- delete/disconnect必须带show读到的revision，使用本画布cN/eN；不能跨画布引用这些局部编号。若已被修改，重新读取并判断是否仍应删除，不沿用旧意图强删。

具体数组见 [操作与示例](references/operations.md)；可直接解析的示例在 [examples.json](references/examples.json)。

## 排布

`linnya-canvas arrange workspace:/讨论.canvas --request-id layout-001 --algorithm tree --scope c1,c2,c3`

- tree生成树状投影；多父或环按先到父节点排，其余线保留并报告。复杂依赖用layered。
- grid支持`--columns 3`；layered使用ELK分层。方向为`--direction right|down`。
- 未指定scope代表整张画布。整理新增卡时明确写它们的ref/ID，避免挪动原卡。
- apply末尾也可放一个arrange，elementIds可含本批ref；新增、连接与排布仍一次原子提交。
- 批量新增后需要局部排布时，优先把arrange放在同批末尾，并用elementIds明确本批ref。500条限制按原始CLI动作计算，arrange本身算一条；例如300次add加一次arrange共301条，布局展开的坐标更新仍在同一事务内。
- 不带布局的大批新增可能沿默认空位搜索形成长横排；“显示全部”受最小缩放约束，未必能同时展示全部卡。新增与局部布局同批提交可避免这种暂态长横排。
- groups是二维ID/ref数组，每组直接是一个数组，例如`[["$a","$b"],["$c"]]`，不是带elementIds或columns的对象数组；columns对整次grid生效。groups只把多个集合分开排，不建立二阶段的分组实体。锁定/编辑中的位置不会被挪动。
- 排布范围含分区或分区成员时按分区排：每个区内有连线的卡按所选算法排，零散卡排在下方，分区收紧到刚好包住成员，各区按阅读顺序紧挨着摆。要整理分区，把分区本身放进elementIds；只列分区不列成员时，成员原样随分区平移，分区不收紧。区内有锁定或正在编辑的卡时，该分区留在原地。
- 分区默认按面积自动折行。要排成沿一个方向读的流程，用`--sections-per-line N`指定每行最多几个分区（`--direction down`时是每列），N不小于分区数就是一行排完；留在原地的分区不计数。
- `--follow-section-links`让区内没有区内连线的卡（grid下是全部成员）按它们连到其他分区的卡定先后，跨区连线少交叉；没有跨区连线的卡留在原格，区内有连线的卡仍由所选算法排在区内上方。它只调先后：配`--columns 1`使每区排成一列，上下次序才对着相邻分区，例如`linnya-canvas arrange workspace:/流程.canvas --request-id flow-001 --algorithm layered --columns 1 --sections-per-line 7 --follow-section-links`。apply末尾的arrange用字段`sectionsPerLine`、`followSectionLinks`。

## 用户确认与撤回

- 改动按“对话×画布”累计成组，子Agent共享组；run结束不结束组。
- 累计删除用户创建的卡达到20张，或排布移动至少20张且覆盖其九成，会返回pending。
- pending代表**尚未执行**。回复提醒用户在画布点允许或不允许；不能自行批准或换命令绕过。
- groups可查询本对话审批结果。被拒绝、替换或过期的请求不能直接重放为新写入。
- 用户拒绝后停止该删除意图；除非用户重新明确要求，不要建议或执行拆成小批、换request-id或改命令来删除相同目标。程序的数量阈值不是新的用户授权。
- 用户可在画布撤回整组或部分卡；其他来源的后续改动会被保留。

## 查询与图像

- `show <画布路径> <cN|eN>`：单卡全文/线属性。
- `find <画布路径> [文字] [--tag 标签名] [--status 标签名]`：按当前正文、可访问标题与标签搜索；文字里写`#名称`也能搜到标签。
- `neighbors <画布路径> <cN> --depth 2`：相邻卡与连接。
- `region <画布路径> 左上`：九宫格区域；也支持上方/右上/左侧/正中/右侧/左下/下方/右下。
- `check <画布路径>`：共享正式曲线几何的检查；不移动任何卡。
- `receipt <画布路径> <request-id>`：只读查询当前对话的持久回执，含pending/committed/denied等状态；未找到返回null，不触发提交或批准。
- `render <画布路径> --format png --width 1440 --height 900 --theme light`：返回单次提交版本的图像locator。
- render在画布未打开时也可运行；用read_file读取返回的conversation:图像，不传图片inode或字符窗口。
- 图片/文档封面不可用时会明确报告。画布中的画布卡只显示身份牌，避免递归展开。
