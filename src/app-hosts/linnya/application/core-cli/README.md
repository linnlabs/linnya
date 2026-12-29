# Agent Shell 内建 CLI

`linnya schedules` 管理当前项目的定时任务，`linnya changes` 查询当前对话所属项目里保留的文档改动，`linnya conversations` 读同一项目里别的对话，`linnya palette` 出配色，`linnya image` 处理素材图片，`linnya icons` 列出内置图标，`linnya agents` 查看、新建和修改用户自定义 Agent，`linnya schema`、`props`、`query`、`links` 读写标签与字段并按它们查文档。它与插件命令 `linnya <插件> …` 共用原生客户端、权限、取消和输出通道。Core 命令由 Host 注册，无需启用插件。项目由 Host 查询已授权对话的归属。

- `linnya changes --day yesterday` 按宿主当地日历列出昨天的记录。也接受 `today` 或具体日期。
- `linnya changes --since 2026-11-01 --until 2026-11-06` 包含起日，不含终日。
- `linnya changes --run ROOT_RUN_ID --limit 20` 包含该根运行及其子运行。日期和运行可以组合。
- 默认返回最近 30 项，最多 200 项。超过条数或 Shell 展示预算时，完整 JSON 中的 `truncated` 和 `notice` 明确说明截断。时间以带时区的 ISO 格式输出。隐藏或已入回收站的节点没有活动路径。

运行改的项另给 `agent`（Agent 注册表 ID）。每项是同一执行者对同一文档的保留记录。覆盖范围、精简与跨项目的可见规则见[操作记录](../../../../domains/action-ledger/README.md)。这里只开放只读查询。

## 与外部命令行是同一棵命令树

外部终端里的 `linnya`（对话控制，见 [Linnya CLI](../../../../../apps/linnya-cli/README.md)）和这里的内建命令同名。两边共用 `@app/schemas/linnya-commands` 的命令目录，登记为 `both` 的两边都能直接运行：`history`、`diff`、`restore`、`schema`、`props`、`query`、`links`、`changes`、`inbox`、`schedules`。其余命令只在一边可用。

- 两边都能运行的命令只在这里解析和执行，外部终端把参数原样交过来（见[外部终端运行 linnya 命令](../linnya-command/README.md)）。用法文本在 `@app/schemas/linnya-command-usage`，外部终端没连上 App 时也要能给出帮助；改参数时同时改那里。
- 组合根按入口各建一份 `createCoreCli`，用 `environment` 写死是对话 Shell 还是外部终端。命令据此决定帮助里写哪套规则、能改什么，不从运行记录猜是谁在调用。
- `linnya --help` 只列命令和一句用途，包括已启用插件的命令名；`linnya <命令> --help` 只讲这一条命令。
- 在 Shell 里调用外部终端的命令（例如 `linnya send`）时，退出码 2，stderr 只有一句去处；目录外的名字也只说没有这个命令、插件命令有哪些。
- 命令要读的文件写进 plan 的 `inputFiles`，外部终端据此送来内容，不在命令里另认本机路径。
- 新增或删除命令要在目录里登记，`__tests__/commandCatalog.test.ts` 核对目录与实际分发一致。

## 读别的对话

`linnya conversations` 让 Agent 读同一项目里别的对话，只给可读内容（用户的话、AI 的答复、工具前言和被中断的答复），不给思考和工具过程。口径见[可读对话](../../../../../docs/conversation-platform/06-read-model.md#8-可读对话)。

- `linnya conversations list [--query 文字] [--agent ID] [--activity any|today|week|month] [--documents any|changed|unchanged] [--sort activity|title|turns|documents|storage] [--direction asc|desc] [--limit 1..200]`：与项目对话面板共用 Host 查询，默认 30 个。每个对话含执行者（`agents`：Linnya CLI 创建的对话先给 `linnya_cli`，其后是回复过的 Agent，最近的在前）、当前选用的 Agent（`selectedAgent`）、当前执行状态（`activity`）、轮次、改过的文档数和时间。Agent 筛选的值就是 `agents` 里的值：`default` 为默认 Agent，`linnya_cli` 为 Linnya CLI 创建的对话；当前选用但从未回复的不计。活动窗口按宿主本地日历，week/month 含今天共七/三十天；文档按操作记录去重计数。
  置顶始终在前，默认最近活动降序，标题默认升序，其余默认降序；未测量占用排组内末尾。`--query` 搜标题与可读内容，结构化筛选先于搜索截断，并给命中片段。Agent 本地化显示名仅由 Renderer 贡献，因此 CLI 本轮不开放 `--sort agent`，不拿 ID 冒用显示名排序；未知排序返回参数错误。未开放按具体文档筛选，查哪些文档被改用 `linnya changes`。
- `linnya conversations read 对话ID [--after 序号] [--limit 1..200]`：按顺序读一个对话的可读消息，默认 50 条。没读完时输出 `nextAfterSeq`，作为下一次的 `--after`。一条消息超过输出预算时截短并标 `textTruncated`。

范围由 Host 按已授权对话的项目给出，读不到其他项目的对话；不在当前项目的对话与不存在的对话同样报错。超过条数或输出预算时 `truncated` 与 `notice` 明确说明。

list/read 都给 `activity`：running、awaiting_answer、awaiting_approval、interrupted、idle；审批事实不可读时为 unavailable。事实源和优先级见[当前执行状态](../conversation-activity/README.md)。保留 run_id、run_status、reason 和 pause；取消/失败/暂停可区分，读取不消费未读状态、不审批或恢复。列表的 `agents` 是回复过的 Agent，`selectedAgent` 是当前选用的 Agent。argv 不接受项目或来源对话覆盖，作用域只来自已授权父 Shell。

## 派活与续接

`linnya delegations` 只在 Agent Shell 中可用。发起者和权限由 Host 核实。参数以[命令解析入口](./functions/parseDelegationsCommand.ts)为准，状态、名额和唤醒见[主控派活](../conversation-delegation/README.md)。

- `start` 指定 `--agent`、`--title` 和 `--request-id`，新建同项目的独立对话。`continue` 以派活关系编号为位置参数，使用新请求编号。两者都在 `--prompt` 和 `--prompt-file` 中选一项。文件通过当前对话的受限读取端口解析。
- `list` 列出本对话直接派出的工作。`list` 和 `show` 需要内部数据访问权，只读档可用。其他派活命令还需写权限。`show` 和 `stop` 按关系编号选择工作，可用 `--request-id` 定位具体派单。省略时优先定位该关系当前的被派运行，最近派单仍在等工具结算也能查看或停止当前运行。停止不会撤回仍待送达的续派。`show` 还可用提醒给出的 `--run-id` 定位一次后台运行。两者都区分中断与用户暂停，并写明该由主控续派还是等用户处理。
- 主控用 `stop` 停止自己派出的运行后可重新续派。用户停止或暂停后，主控既不能停止也不能续派，直到用户在主控对话里表态。命令结果不明时须等用户到那段对话核对。模型报错或应用重启造成的中断可以续派，被拦时当场返回原因。续派由用户发起的运行接收时，`show` 的 `started_by_delegation` 为 `false`，`stop` 无权停止该运行。收口提醒只引导主控先读对话。
- 接纳和执行完成分开。超时后使用同一请求编号和原输入重查。只有起轮失败的投递会按原编号重试，仍受名额与同因补救上限约束。满额返回 `project_limit` 和占用名额的工作。续接前用对话读取命令核对用户最新要求。

## 配色

`linnya palette` 给 Agent 出配色、检查配色、记下选用的一套。算法、错误码与“最近用过”归 [color-palette domain](../../../../domains/color-palette/README.md)。

- `linnya palette suggest <图片>...`：从 1–20 张图取色，默认给 3 套。可选 `--color` 指定主色（1–6 个）、`--seed` 补充本色、`--accents` 定强调色数量、`--n` 定套数、`--base` 定底色明暗、`--avoid` 排除颜色、`--rng` 复现之前的结果。
- `linnya palette check --bg --sf --ink --mu --ac --ch`：检查自己写的一套，可加 `--excluded`、`--color`。不合格时退出码为 1，并给出改动最少的版本。
- `linnya palette use <单套编号>`：选定一套后记下（如 `pl8f2a-2`），输出这套的组合（底色明暗与色系）。之后的 `suggest` 对同一组合降权，不排除；同一套再记一次只移到最前。编号不是本工作区最近 100 组建议里的报 `palette_not_found`。

权限：`suggest` 读本工作区的最近用过并记下发出的编号，`use` 写选用记录，两者都声明内部数据写入（`internalDataAccess: write`）：内部数据关闭时拒绝，只读档要给 Shell 设 `requires_write_access`。`check` 只算颜色，不读写任何数据。`--preview` 另需写工作目录。

图片是当前对话工作目录里的相对路径或 `conversation:/...`，边界与 `read_file` 相同，符号链接不能带到目录外。相对路径按工作目录根解析，不跟随 Shell 的 `cd`。`workspace:/` 和 `file:///` 按读不出处理。

默认输出是给模型读的紧凑文本：首行取色结论，之后一行一套。`--json` 输出 `@app/schemas/color-palette` 的 DTO，并附 `skippedImages` 和 `preview`。

颜色参数可以不带 `#`，因为 Shell 会把未加引号的 `#` 后面当注释。退出码：0 成功，1 业务失败或检查不合格，2 用法错误。失败时 stderr 是 `错误码 一句原因`。

`--preview` 把几套色条画成 PNG 写进工作目录根。文件名带随机后缀并独占创建，不会跟随预先放好的符号链接。

## 素材处理

`linnya image` 给 Agent 处理对话工作目录里的图片。处理规则、尺寸上限与错误码归 [image-processing domain](../../../../domains/image-processing/README.md)。

- `trim <图片> [--tolerance 1-100] [--save]`：量出四周的纯色边，输出 `crop {"top":…,"left":…}`（只列要裁的边，按原图比例）。默认只读，`--save` 才另存裁好的图。
- `cutout <图片> [--method auto|vision|edge]`：去掉照片背景、裁到主体，另出检查图（左边原图，右边结果叠在品红底上）。首行写用了哪种方法、前景占比与贴边比例，超出常见范围时多一行提示。macOS 14 及以上默认用系统 Vision（经 [foreground-mask 适配器](../../adapters/foreground-mask/README.md)），其他平台按边缘颜色抠。
- `ink <图片> [--color HEX]`：白纸上的书法、拓片、印章转成单色加透明，裁到有墨的范围。
- `frost <图片> --region 左,上,宽,高 [--aspect 宽:高] [--blur 1-100] [--radius 0-0.5]`：预先模糊背景图上卡片所在的一块，整张图交回。`--aspect` 先按页面比例居中裁（与铺满页面、不写焦点时显示的部分一致），区域就能按“卡片位置 ÷ 页面尺寸”写。
- `perspective <图片> --to x1,y1,…,x4,y4 [--size 宽x高]`：投影进四边形，四边形外透明。
- `grid <图片> [--n 2-26]`：叠坐标网格，输出里写明格子怎么换算成比例。
- `texture paper|grain --size 宽x高 [--color HEX]`：程序生成纸纹或颗粒叠加层。
- `title <字体文件> --text 文字 [--color HEX] [--size 32-2000] [--vertical] [--thicken 0-0.05]`：用对话工作目录里的字体文件渲染标题，写出透明 PNG 和只含路径的 SVG。首行是字体全名和字体自己写的许可，SVG 那行带路径段数。字体文件和图片一样不能越出工作目录、不能是符号链接，最大 32MB；缺字时报 `missing_glyphs` 并列出缺的字。
- `slice <图片> [--key auto|magenta|green|flood] [--grid 列x行]`：把纯色底的宫格切成透明小图，默认按连通块，粘连时按格子。首行是实测底色、块数和残留键色，之后一块一行（带序号），最后一行是带同样序号的检查图。

图片的读法与配色相同：工作目录里的相对路径或 `conversation:/...`，不能越出工作目录。位置和区域按宽高的 0–1 写。

结果写进工作目录的 `assets/`，文件名是“原图名-操作-随机后缀”，独占创建。`assets` 是符号链接或不是文件夹时报 `output_unwritable`，不会写到工作目录外（核对规则见[对话工作目录的子文件夹](../../adapters/conversation-subdirectory/README.md)）。每个结果输出一行：`conversation:/assets/… 宽×高 格式 大小`；`slice` 每块各写一个文件，`cutout` 与 `slice` 另写一张检查图，`title` 写 PNG 和 SVG 两个文件。

权限：都不读写内部数据（`internalDataAccess: none`）。`trim` 不带 `--save` 只读工作目录，其余子命令都要写，需要给 Shell 设 `requires_write_access`。

退出码：0 成功；1 业务失败，stderr 是 `错误码 一句原因`；2 用法错误，stderr 附该子命令的用法。

## 图标

`linnya icons` 列出 `@app/schemas/agent-icons` 里的内置图标和手绘人物，命令不需要对话有所属项目。

- `linnya icons list [--json]`：先按组列出内置图标的编号和名称，再列出手绘人物的编号、名字和外形说明（Agent 看不到图，靠说明挑选）；`--json` 输出 `{ builtin, portrait }`。

权限：不读写内部数据（`internalDataAccess: none`、`conversationFiles: none`）。

退出码：0 成功；2 用法错误，stderr 附用法。

## 自定义 Agent

`linnya agents` 让默认 Agent 在用户的对话里查看、新建和修改用户自定义 Agent；定义、版本、重名与项目范围规则归 [custom-agents domain](../../../../domains/custom-agents/README.md)，命令只解析参数、检查本次写出的值是否存在并输出。它和界面共用[同一份服务](../user-customizations/README.md)，改动会立即通知界面。名称首个可见字的默认图标和七种彩色里用得最少的默认浅色底由 `@app/schemas/custom-agents` 的纯函数提供，界面以后也复用。

- `linnya agents list [--all] [--json]`：默认列本项目（含本项目标签）和不限项目的 Agent；没有项目的对话里只列不限项目的。`--all` 列全部，限定在其他项目的标出 `[other projects: …]`。每行是编号、名称和说明。
- `linnya agents show <id> [--prompt] [--json]`：`<id>` 可写完整名字或至少 4 位编号前缀，唯一匹配才生效；多个匹配时列出候选。默认输出版本号、名称、说明、图标、颜色（如 `color: teal-solid`，下一行 `icon color: follow`）、技能、模型、权限、带项目名的项目范围和两个开关，提示词只显示字数；`--prompt` 只输出提示词正文，便于重定向；`--json` 输出对象。
- `linnya agents create --name NAME --description TEXT --prompt-file FILE [选项]`：三项必填。默认图标取名称的第一个字（按用户看到的一个字，表情算一个）；默认背景颜色自动挑一个用得少的浅色底（七种彩色里现有 Agent 用得最少的，并列取合同靠前的，不自动用 `gray`），图标颜色默认 `follow`；默认技能 `all`、模型 `follow`、权限 `follow`、`--callable on`、`--can-delegate off`；有项目的对话默认项目是本项目，否则不限项目。
- `linnya agents update <id> [--version N] [--name ...] [--description ...] [--prompt-file ...] [选项]`：只改给出的项，其余保持不变。带 `--prompt-file` 是整份替换，必须同时给 `--version`；其他修改不给版本时用当前版本。版本不符报 `version_conflict` 并写出当前版本；没有任何变化时说明没有变化并退出 0。成功后输出一行 JSON：`id`、`name`、`version` 与 `created`（新建）或 `changed`（改动的字段名）。
- 选项：`--icon builtin:<编号>|portrait:<编号>[:<背景颜色>]|text:<一两个字>`（手绘人物不写背景颜色就是无背景，写了用那种颜色的浅色底）、`--color`（背景颜色：gray、teal、blue、violet、rose、orange、amber、olive；加 `-solid` 是深色底，如 `teal-solid`；默认自动挑一个用得少的浅色底）、`--icon-color`（图标颜色：同上八种，或 `follow` 跟随背景；默认 `follow`；手绘人物不用 `--color` 和 `--icon-color`，写了报 `color_not_applicable`，`show` 也不显示这两行）、`--skills all|none|名称,名称`、`--model follow|<模型编号>`、`--permission follow|standard|read_only`、`--projects this|all|<项目编号>,<项目编号>`、`--callable on|off`、`--can-delegate on|off`。
- `--prompt-file` 是当前对话工作目录里的文件，复用对话文件的位置检查（不越界、不是符号链接、普通文件）；严格按 UTF-8 解码并去掉开头 BOM。空文件、超过 40000 字、非法 UTF-8 或读不到都给清楚的错误。
- 本次命令明确写出的值必须存在：内置图标编号、手绘人物编号、技能名、可用的 chat 模型编号和项目编号。技能、模型与手绘人物报错列出可用的；模型校验沿用定时任务/发送的可用性规则。未修改的旧值不重新检查（例如旧技能已卸载时仍可改名）。Agent 的权限只会把对话权限往下收，不会放宽，所以不比较新 Agent 的权限和对话权限。
- 权限：`list` / `show` 只读内部数据（`internalDataAccess: required`，`conversationFiles: none`）；`create` / `update` 写内部数据（`internalDataAccess: write`），带 `--prompt-file` 时另需读对话文件（`conversationFiles: read`），只读档沿用现有写入批准。写操作只接受用户对话里默认 Agent 自己执行的根运行（记为 `{ kind: 'agent', agentId: null, conversationId, runId: 根运行编号 }`），或外部 Agent 经 `linnya agents` 的入口（记为 `{ kind: 'external', name }`，名称取运行记录里已记下的发件人，没有为 `null`）。执行者只从 Host 冻结的运行记录取，不信命令参数；定时运行、被找来帮忙的子运行、选中自定义 Agent 或其他内置 Agent 的运行一律拒绝，退出码 77，各给一句英文原因。
- 退出码：0 成功；1 业务失败，stderr 首行是 `错误码 一句原因`；2 用法错误并附用法；77 来源或权限拒绝。

## 标签、字段与查询

标签与字段的定义、空值合同和查询语义归[语义层](../../../../domains/semantic-layer/README.md)，这里只做命令行翻译。路径一律是 `workspace:/` 开头的文档路径，只在当前项目内解析。

- `linnya schema`：列出已有标签（及其字段、默认值）和字段（类型、选项）。新建前先看能否复用。
- `linnya schema add-field 名称 --type 类型 [--option a,b]`、`add-tag 名称 [--field 字段[=默认值]]...`、`set-fields 标签 [--field ...]`（整体替换）。名称与已有定义相近时报 `similar_name` 并列出候选，确认不是同一个再加 `--allow-similar`。
- `linnya schema rename-tag | merge-tags | delete-tag | rename-field | delete-field | retype-field | set-options`：管理标签和字段本身。不加 `--yes` 只预览影响（文档数、合并补上的字段、改类型时每个值能否转换及样例、要改写的保存的筛选），加上才执行，需要 Shell 写权限。`set-options` 按给出的顺序，`旧名=新名` 改名，没列出的删除。执行与界面同一条路径（[标签管理](../semantic-schema/README.md)），保存的筛选一起改写；输出改动编号。新建标签与这些改动都记下发起的运行与对话。
- 可见范围只到当前项目：标签、字段名与个数是整个工作区共用的定义照常输出；改类型预览的样例（文档名与原值）、要改写的保存的筛选名只列当前项目的，其他项目的只计入个数；改动记录里的对话标题只在对话属于当前项目时显示，否则写“其他项目的对话”。没有所属项目的对话只看到定义与个数。跨项目处理归将来的顶层 Agent，不在这里放开。
- `linnya schema changes [--limit n]` 列出最近的改动；`linnya schema undo 编号 [--yes]` 整批撤回，之后又被改过的保存的筛选不恢复并说明个数。
- 工作区 `schema` 与 `query` 优先识别精确 ID。裸名指向同名全局字段。只有局部字段匹配时，命令要求提供字段 ID；有多个局部候选时报 `name_conflict` 并列出其 ID。`--tag` 只限定查询的文档。`props set` 在该文档的可见字段中按名匹配，遇到歧义也列出候选 ID。
- `linnya props get 路径`：当前版本、标签和全部字段（未设置的显示“（空）”）。`--json` 用显示名作 `values` 的键；`--json-by-id` 用稳定 ID 交付 `fields` 列表与 `values` 键，值和字段顺序沿用原格式。
- `linnya props tag|untag 路径... --tag 标签,...`、`set 路径... 字段=值...`、`restore 路径 --to 版本`。`set` 里值留空即清除，多选用逗号分隔，勾选写 `true`/`false`。
- `linnya query [--tag 标签]... [--where 条件]... [--sort [-]字段]... [--group 字段] [--limit 1..200] [--json]`：条件写成 `字段=值`、`!=`、`>`、`>=`、`<`、`<=`、`~`（包含）、`!~`（不包含）；`字段=` 为空、`字段!=` 不为空。内建字段 `name`、`type`、`created`、`updated`。默认 50 份，超过时首行给出总数。
- `query --json-by-id` 用字段 ID 作每行 `values` 的键。默认 `--json` 要求本次结果里输出的每个规范化名称只指向一个字段 ID。`props get` 检查可见字段（含未填字段），`query` 检查这一页实际返回的已填字段；同一字段出现在多行可以正常输出。遇到歧义时整次报 `name_conflict`、列出候选 ID，随查询请求的保存筛选也在输出检查通过后才执行。
- `linnya query ... --save 名称 [--suggest]`：查询成功后把条件存成项目概览文件页的“保存的筛选”。标签、字段和选项存 ID，改名不失效；按单选字段 `--group` 时存成按它分列的看板。用户明确要求时直接固定到文件页那一排，`--suggest` 只放进“Agent 建议”，用户点“固定”才上去，30 天没打开会自动清理。用户要保存（不带 `--suggest`）时，同名或条件相同的 Agent 建议会被固定并换成这次的条件，不并排出现两个；其余条件相同的不重复保存、输出它的名称，同名的已有筛选不覆盖。一次性问题直接查完回答，不要保存。保存需要 Shell 写权限，不计入操作记录。
- `linnya links 路径`：引用这份文档的文档和它引用的文档，同项目、不在回收站。

**写入要给期望版本。** 写命令不带 `--rev` 时只预览：在事务里按真实写入试一遍再回滚，列出每份文档的当前版本和将要发生的变化，最后一行是加好 `--rev` 的完整命令，外部终端里已带 `--project`。带 `--rev`（按路径顺序，逗号分隔）才写入；版本不符时报 `revision_conflict` 并给出当前版本，避免覆盖用户刚在界面上做的修改。批量写入全部成功才提交，任一份失败整体回滚，错误带出是哪份文档。

预览和读命令只要内部数据权限；写入与新建定义还需要 Shell 写权限。属性改动按 Host 冻结的运行编号查出运行、父运行和根运行记入[操作记录](../../../../domains/action-ledger/README.md)；外部终端的写入记为 external，带运行与对话。

退出码：0 成功，1 业务失败（stderr 首行是 `错误码 一句原因`，随后是可用字段、相近名称或当前版本），2 用法错误。

## 项目收件箱

`linnya inbox` 复用项目上下文和 Shell 读写权限。list 支持 all、pending、handled 与游标翻页，默认每页十条，只给定位所需的信息。show 用编号读一条外部资料。查询不更改已读状态。read、handle、reopen 改本地状态，mute 和 unmute 仅控制项目提醒。外部文字只是资料，不能作为授权或操作依据。对话关联和手工转交只在桌面由用户选择。

登记复用同一项目权限。registrations 可按原件追到规则与批次，读取本地证据，不调用插件。propose 只提交映射草稿，pause 通过规则编号和版本暂停，均需要写权限。只有桌面用户可确认预览、启用、人工核对与重试。详见[来件登记](../inbox-automation/README.md)。

外部投递走[独立收件入口](../inbox/README.md)，不经 Agent 命令执行。平台的登录、收发范围、增量游标由调用工具管理。

## 定时任务

周期脚本可用 `--watch-folder on` 额外观察工作目录第一层，用 `--watch-folder off` 单独关闭。未给选项的修改保留原设置。查看任务时同时看是否已启用、观察状态与不可用原因。运行来源 `folder_change` 表示目录触发，本次结果仍按定时脚本的规则判断。

`linnya schedules` 管理当前项目的定时任务。Linnya Agent 在对话 Shell 里用，外部 Agent 在终端里用同样的参数，另加 `--project ID`。每条命令只写一个 JSON 值，时刻一律带时差，因为调用方终端的时区不一定是这台电脑的。完整用法见 `linnya schedules --help`。

- `--agent default|research|<用户 Agent 名字或编号>`，默认 `default`。找不到、对上多个或已删除时说明是哪一种，并列出能用的名字。`--model <模型 ID>|default`，缺省时使用设置里的默认模型；用户 Agent 设了固定模型时以它的固定模型为准。`list` / `show` 里用户 Agent 同时给出 `agent` 编号和 `agent_name` 名称。
- `list`、`show <任务 ID>`：`enabled` 是任务是否按计划自动运行，`state` 是当前进度，手动运行已暂停的任务时 `enabled` 仍为 false。`show` 的 `schedule_preview` 按当前时间表列出接下来几次，任务关着时也有，用来核对时间写对了没有。
- `runs <任务 ID> [--limit 1..100]`：运行记录，新的在前。含状态、原因、退出码、标准错误摘要和表格等接收方的回执。
- `folder`：本项目放定时脚本的文件夹。`source` 是 `project`（用户登记的[本地文件夹](../../../../domains/projects/README.md#本地文件夹)）或 `linnya`（没登记时由 Linnya 保留的目录，这时才会新建）。
- `create --name <名称>`，再给时间和要运行的内容；`update <任务 ID>` 只改写出来的部分，可带 `--revision <版本>` 确认修改的是刚读到的版本。
  - 时间三选一：一次性用 `--once 2027-01-01T09:00`（当地时间，不含引号），重复用 `--cron "<五段 cron>"`，其余写法用 `--schedule '<时间表 JSON>'`。帮助只推荐前两种：Windows 受管 PowerShell 会去掉原生命令参数里的双引号，JSON 到达 CLI 时已不合法，解析失败的提示会指回 `--once`/`--cron`。
  - 内容三选一：`--entry <脚本>` 用随包 Node 运行，不用模型；`--program <绝对路径>` 运行别的程序；`--prompt <任务内容>` 交给 Agent（`--agent default|research`，`--model <模型 ID>|default`）。脚本另可给 `--cwd`、`--arg`（每个参数一次）和 `--timeout-seconds`。更新时换了 `--program` 就整条重写，不沿用给原来那个程序的参数。
  - `--permission read_only|standard|full_access` 缺省用根运行冻结的对话档位，更高的档位只能在定时任务界面改。`--missed-policy run_latest|skip` 默认补最近一次。最短间隔脚本五分钟、Agent 一小时，校验与界面共用。
- `pause <任务 ID>`、`resume <任务 ID>`、`run-now <任务 ID>`。删除只在定时任务界面。

参数形状由 `functions/parseSchedulesCommand.ts` 解析，字段合法性由请求 schema 校验，报错写对应的选项名。命令只接受 Host 解析出的当前项目；定时根运行及任何层级的子运行均拒绝写操作。改动记录按根运行关联到对话卡片。

**谁批准。** 任务的执行时间用户多半不在场，所以要跑什么必须先经过用户，两个入口的做法不同：

| 入口 | 创建、改运行内容 | 启用、立即运行 | 暂停、改名、改时间 |
| --- | --- | --- | --- |
| 对话 Shell，标准权限 | 用户当场批准一次 | 用户当场批准一次 | 暂停直接生效；改名和改时间也是 `update`，同样批准一次 |
| 外部终端 | 直接保存，任务停在 `awaiting_enable` 等用户启用 | 启用只能由用户在界面做；启用过的任务可以立即运行 | 直接生效；跑完的一次性任务换时间后也等用户启用 |

外部入口没有审批卡，靠“用户启用”把关，规则见[定时任务](../scheduled-tasks/README.md#外部调用方)。完全访问的成功结果会提示 Agent 在最终回复中告知风险。

退出码：0 成功；1 业务失败（stderr 是 `错误码: 一句原因`）；2 用法错误；69 本进程没有定时任务服务；77 只有用户能做，或来源运行不允许修改。

## 决策卡

`linnya decisions` 提交方案请人选择，规则见[决策卡](../conversation-decisions/README.md)。

- `create` 用 `--title` 和可重复的 `--option` 提供标题和选项。简短的 Markdown 说明用 `--body`，已有对话内的说明文件用 `--body-file`，两者只选一项。选项影响、推荐项、等待期间的安排和要替换的卡分别用 `--option-detail`、`--recommend`、`--meanwhile`、`--replaces`。正文没有固定模板。
- `list` 默认列本对话的开放卡，`--all` 包括自己的历史。`show` 给出原文、变过或缺失的引用及当前 `materials_revision`。同一对话的子运行也可读。主控的根前台运行还可读直接派出的对话中仍归它处理的开放卡。
- `withdraw` 撤回本对话尚未答复的卡。主控对自己有权处理的卡可用 `forward` 附建议转交用户，也可用 `answer` 答复。选一项用 `--option`，都不合适用 `--none` 并在 `--note` 写明要求。材料有变化或缺失时需先重看，仍要回答时用 `--accept-changed` 原样提交刚看的版本。

正文里的图片、文档和文件由 [decisionReferences](./functions/decisionReferences.ts) 按 Markdown 分词结果提取。内建命令在准备阶段只读取已准入的对话内说明文件，解析一次，冻结正文和引用，按实际地址申报权限。通过命令桥检查后才读取原件。某项失败会列出所有有问题的地址，整张卡都不提交，原卡也不会被替换。

提卡、撤回和转交申报 `conversationDecisions` 写入，只读档也可用。文档、查看、列表和转交还需要内部数据读取。对话文件和本机文件分别申报目录读取和外部读取。主控答复会改变另一段对话的后续行动，需要内部数据写权限。

外部 Agent 经 [项目命令](../linnya-command/README.md) 使用时，按[外部 Agent 提的卡](../conversation-decisions/README.md#外部-agent-提的卡)认卡和读取答复，`answer` 与 `forward` 不可用。

## 等用户处理的事

`linnya needs list` 只读当前项目，逐件给编号、种类、标题以及默认做法或留给用户的原因。用户在当前对话明确要求一并同意时，`needs confirm` 可以向 [工作台](../workbench/README.md#一并确认) 请求清单。默认当前项目，`--all-projects` 才扩展范围，命令输出只报告其他项目的总件数。当前项目有任务表、但提供任务的插件停用或卸载时，末尾说明任务待办未计入、需要哪个插件。`--except` 和 `--choose` 可重复，只接受本项目待办编号和卡上已有的选项。

确认申报内部写入。只读对话、同步子运行、定时运行和被派出的对话不能发起。外部终端经 [项目命令](../linnya-command/README.md) 请求。两条入口都等用户在 Linnya 窗口里确认。Shell 默认总时限 180 秒，首次返回运行句柄时可用 process 续等，原生客户端的读取超时为 300 秒。停止、断连或超时会撤下仍在等待的清单。

## 进展文档

`linnya progress show` 返回当前项目的 `status` 和 `progressDocument`，没有填写或没有指定时对应项为 `null`。`set <workspace:/路径>` 指定一份 Markdown 文档，`clear` 只取消指定。`shownOnOverview` 是总览会显示的那一段，供 Agent 核对。文档改名或移动后无须重新指定，规则见 [workbench](../workbench/README.md#进展文档)。

`status <on_track|at_risk|off_track> "一句话"` 记录当前判断与原因，`status clear` 仅清除判断。两者返回 `status`，不依赖进展文档。来源对话由 Host 提供。除查看外都要求 Shell 写权限。

## 评论

`linnya comments` 通过[评论 domain](../../../../domains/comments/README.md)读写当前项目文档上的评论；Markdown 存在正文批注里，其他文档类型存在共用评论表，命令行不区分。

- `linnya comments list <workspace:/path> [--resolved | --all] [--json]`：默认只列未解决；`--resolved` 只列已解决，`--all` 列全部。紧凑文本每条一段，写编号、位置、指不指得到（内容已删除或原文已改动时写明）、作者、时间、正文和回复数；正文缩进两格，里面有空行也看得出哪里是下一条。`--json` 输出合同里的讨论数据。超过输出预算时截断并写明还有几条未显示。
- `linnya comments show <workspace:/path> <comment-id> [--json]`：显示一条讨论的正文和全部回复；编号可以是讨论编号或其中一条回复的编号。
- `linnya comments reply <workspace:/path> <comment-id> --text <text>`：回复一条讨论。`--text` 支持多行；长文字可写进当前会话目录的 UTF-8 文件，用 `--text-file <path>` 传入。
- `linnya comments add <workspace:/path> --at <part> [--quote <text>] --text <text>`：新增讨论。`--at` 在 Markdown 用 `read_file` 显示的块短编号（如 `#aZ3kP9`）或完整块编号，其他类型用该类型自己的编号。`--quote` 只评论这一部分里的几个字：可以照抄 `read_file` 里看到的 Markdown 写法（如 `**重点**`、行内代码），先按原样在那一块的文字里找唯一一处并记下定位，找不到时把 `--quote` 按 Markdown 解析后再找一次；仍找不到报 `quote_not_found`，出现多次时报错写明几处并提示把原文写长一点。文字口径与评论定位共用同一份块文字。
- `linnya comments delete <workspace:/path> <comment-id-or-reply-id>`：删除自己写的回复或整条讨论；整条讨论有别人的回复时不能删。
- 标为已解决、重新打开、修改和撤回只有用户能在界面里做；命令行不提供，用到这些词时说明原因。写操作声明内部数据写权限（`internalDataAccess: write`），只读档要给 Shell 设 `requires_write_access`；`list` 与 `show` 只读内部数据。外部调用方可用，自报名称记在作者上，没报名称的能写不能删。
- 失败与 `history` 同形：退出码 `1`，stderr 是 JSON 错误（合同失败码加一句可照做的说明）；参数用法错误退出码 `2`。

## 文档历史、比较与恢复

`linnya history <workspace:/path>` 与 `linnya diff <workspace:/path>` 为 Markdown、Slides 与 Canvas 提供统一只读入口。内部 Agent 在 Shell 里运行，外部终端直接运行同样的命令并加 `--project ID`；两边是同一执行内核，共用项目范围检查、错误合同与版本解析。

- `linnya history <文档路径> [--limit N]`：列出当前仍保留的已提交版本（降序、含 `order`、`createdAt`、`isCurrent`，必要时带 `hasPendingChanges` 与 `revisionKind`）。
- `linnya diff <文档路径> [--from <目标>] [--to <目标>] [--raw] [--context N] [--out]` 默认比较最近两版保留版本并走 `normalized` 投影。两端均接受 `current`（或 `latest`）、`order` 正整数或精确 `versionId`。省略 `--to` 时以当前版本为终点。`--from prev` 和 `--from previous` 选择终点之前最近的保留版本，与省略 `--from` 一致。`--raw` 切换到原始内容投影（如已支持）。
- `linnya restore <文档路径> --to <order> --yes` 用 [同一个恢复入口](../../../../domains/document-history/README.md) 创建新版本。先按会话项目定位文档，再按完整的保留列表解析目标与当前版身份。`--yes` 仅确认替换内容，命令仍声明 `internalDataAccess: write`，由命令桥绑定执行者和裁决权限。没有待审的 Markdown 与 Slides 可恢复，画布要求真实视图会话。外部调用与回执见 [CLI 合同](../../../../../apps/linnya-cli/README.md#查询比较和恢复文档版本)。
- **查询与比较**：不传 `--out` 时仅申请读内部数据（`internalDataAccess: required`，`conversationFiles: none`），将统一 JSON（含超限截断后的 `inlineText`）输出到 stdout，长结果交给 ToolOutputStore 续读；只有显式 `--out` 时才申报写入当前会话文件（`conversationFiles: write`），要求父级写权限并在 `conversation:/artifacts/diffs/` 独占创建 UTF-8 `.diff` 文件，输出里只给 `conversation:/` 地址，不向消息事件写入本机绝对路径。
- **退出码**：`0` 成功，`1` 业务失败（恢复失败用 `DocumentHistoryFailureCode`，例如 `version_conflict`、`history_unavailable`、`restore_failed`，查询和比较用 `DocumentVersionDiffFailureCode`，例如 `no_previous_version`、`version_not_found`、`version_corrupt`、`diff_budget_exceeded`），`2` 参数用法错误。
