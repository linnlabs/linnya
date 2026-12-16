# Slides CLI：Agent 使用合同

`linnya-slides` 是 Linnya 受管 Shell 中的 Slides 命令。外部 Agent 通过 `linnya tools call plugin_cli` 运行同一套命令。创建或编辑文稿仍用 Workspace 文件工具写 deck.js。

## 用户需要 PPTX 文件时

- Linnya 内置 Agent 说明产品界面“更多”菜单的导出入口，不要自行导出。
- 外部 Agent 连接正在运行的 Linnya，在目标项目中调用 `plugin_cli` 导出可编辑的 PPTX。需要内部数据访问和会话文件写入权限。将下例中的项目和文稿 ID 换成实际值。

```sh
linnya tools call plugin_cli --project '<project-id>' --args-json '{"plugin_id":"slides","argv":["export","--presentation","<presentation-id>"]}'
```

成功后核对报告中的文稿版本，从回执的 `conversation_files` 取对应文件的 `path` 交付。若有未解决的草稿，先修复并重新验收。独立只读 Slides CLI 不能导出。

## 质量检查

质量检查有两个等价入口：`ppt_inspect` 适合直接消费精简 observation，`linnya-slides inspect` 适合取得完整机器 JSON 后用 Shell、脚本或 benchmark 处理。两者共享同一套 inspection 事实和问题分级，按消费方式选择即可，不要求重复执行。

## presentation ID

CLI 的 `--presentation` 接收 presentation ID，不接收 Workspace locator、inode 或文件名。ID 来自：

- `write_file` / `edit_file` 成功 observation 中的 `presentation_id`；
- `read_file` 结构化结果中的 `details.presentationId`。

不得根据路径或文件名猜 ID。

## 命令选择

| 目的 | Agent 入口 |
|---|---|
| 页面内容、代码组织和源码位置 | `read_file(locator="workspace:/.../*.slides")` |
| 构建状态、检查提示、证据和建议 | `ppt_inspect`（精简 observation）或 `linnya-slides inspect --presentation <id>`（完整机器 JSON） |
| 指定页的 JPEG 检查图 locator | `linnya-slides render --presentation <id> --slide <number>` |
| 用户在编辑器里改过哪里、两版源码差在哪 | `linnya history <workspace:/.../*.slides>` 找版本，`linnya diff <workspace:/.../*.slides> --from <n>` 对比 |
| 检查某个字体族 | `linnya-slides fonts check --family <name>` |
| 按脚本查 Office 通用字体 | `linnya-slides fonts list --script <latin\|eastAsian\|complex>` |
| 只在本机放映时查已安装字体 | `linnya-slides fonts list --script <...> --target local` |
| 按图片取色、出几套配色 | `linnya palette suggest <图片...>`（Linnya 内置命令，见下方“配色”） |
| 检查用户给的整套配色 | `linnya palette check --bg ... --sf ... --ink ... --mu ... --ac ... --ch ...` |

`inspect` 和 `render` 可用 `--slide N` 选择单页，或用 `--from N --to M` 选择闭区间；单页和范围不能同时传。省略这三项表示整份文稿。`inspect` 可用 `--max-slides N` 限制返回页数，也可用 `--heuristics` 附加 Tier-2 低置信提示。需要核对已知源码对象的最终几何时，可重复传 `--source-range start:end`，最多四次；范围是 1-based 闭区间。CLI 只执行显式选择，不会根据任务类型自动挑选页面。

以下最小样例会由 Skill guard 送入真实参数解析器：

- `linnya-slides inspect --presentation example-presentation`
- `linnya-slides inspect --presentation example-presentation --slide 1 --heuristics`
- `linnya-slides inspect --presentation example-presentation --source-range 120:130 --source-range 210:220`
- `linnya-slides render --presentation example-presentation --slide 1`
- `linnya-slides render --presentation example-presentation --from 2 --to 4`
- `linnya history workspace:/example.slides --limit 10`
- `linnya diff workspace:/example.slides --from 6`
- `linnya-slides fonts check --family Inter`
- `linnya-slides fonts list --script eastAsian`
- `linnya-slides fonts list --script eastAsian --target local --limit 20 --offset 0`

## 查找、比较和恢复版本

写回与当前正式版完全相同的源码会成功返回 `changed: false`，不增加版本。`linnya history`（Core 内置命令，也支持外部 `core_cli` 工具）新的在前列出版本号、时间和版本类型（`revisionKind`: `codegen` 是写 deck.js、`edit` 是用户在编辑器里直接改、`restore` 是从历史恢复）。

用户明确要求退回某一版时，先从 `history` 核实编号，再用 `linnya restore workspace:/example.slides --to 6 --yes`。外部调用通过 `core_cli` 传 `["restore","workspace:/example.slides","--to","6","--yes"]`。恢复需要写权限，会替换当前内容并清除失败草稿。它会产生新版本，核对 `history` 的 `restoredFrom` 和 `diff --raw` 即可，无需从差异拼回旧源码。

用户说“我调过几页”“我在编辑器里改了”时，不要重渲染整份去比像素：先 `linnya history <workspace:/.../*.slides>`，取最近一条 `codegen` 的版本号当 `--from`，再用 `linnya diff <workspace:/.../*.slides> --from <n>` 对比到当前版。报告的 `domainSummary.payload.changes`（`slides.manual_edits.v1`）逐项列出页（`slideKey`）、对象（`editKey`）和变化；默认内联输出 unified diff，大差量或需文件时加 `--out` 写入会话目录，读 `output.filePath`。编辑器的改动只落在 `compose.manualEdits` 里，下次改稿保留这些值，除非用户要撤掉。

- 不给 `--from` 时对比当前版和它的上一个保留版本；`--to` 可以指定较新的一版。版本号可能有空洞（历史会清理），以 `linnya history` 列出的为准。
- 编辑器第一次保存会给几百个调用点加 `/*@slides-id:…*/` 注释，`linnya diff` 默认按 `normalized` 忽略这些注释；需逐字核对时加 `--raw`；改 deck.js 时这些注释原样保留，不要删。
- 不加 `--out` 时为纯只读，可直接调用；加 `--out` 会写会话目录，需要写权限。有未通过的草稿时，草稿源码不在历史里，用 `read_file` 读。

## 配色：linnya palette

`linnya palette` 是 Linnya 内置命令，不属于 `linnya-slides`。图片写工作目录相对路径或 `conversation:/...`；颜色写 6 位、不带 `#`，否则 Shell 会当成注释。`suggest` 会读写本工作区的“最近用过”（少给最近选用过的配色），只读对话里调用 Shell 时传 `requires_write_access: true`。

```text
linnya palette suggest assets/cover.jpg assets/p3.jpg assets/p7.jpg
本色 青铜绿#5f7a5c(62%,3图) 土褐#8a6a4a(21%,2图) | 排除 品红315°-15°
pl8f2a-1 同色系·染纸·绿 bg#e8eddf sf#f4f6ee ink#1f2a1e mu#5a6656 ac#4f7a4a ch#2f5a30,#4f7a4a,#7a9a70,#a3bb98,#c8d6bf
```

首行是取色结论和要避开的色相，之后一行一套。按内容选一套，不必选第一套；都不合适时再运行一次，每次结果不同。标“染纸”的是带色相的淡底，整页用属于小众，默认选“浅底”或“深底”的那几套（见 [design.md](./design.md) 背景基调），想要更多中性候选时加 `--base light` 或 `--base dark`。可选 `--color` 指定必须出现的颜色（用户指定颜色时用）、`--avoid` 排除颜色、`--base light|tint|dark` 定底色明暗、`--accents 1-6` 定强调色数量。

写进 deck.js：

| 输出 | `direction.palette` | `theme` |
|---|---|---|
| `bg`、`sf` | `backgrounds: [bg, sf]` | 背景与面板 |
| `ink` | `ink` | 正文 |
| `mu` | `muted` | 次要文字 |
| `ac` | `accents` | `accent1`–`accent6` |
| `ch` | `chart` | `chart.palette` |

配色来源写 `direction.imagePalette`：用了取色结果写 `{ id: "pl8f2a-1", excludedHues: [[315, 15]] }`，度数照抄“排除”那一项，没有排除项写 `[]`；报 `no_subject_color` 时写 `{ unavailable: "no_subject_color" }`，按方向里的配色逻辑配色；最后没用照片时写 `{ unavailable: "no_photos" }`；灵感配色固定、没有取色时写 `{ source: "inspiration" }`。排除色相里的颜色不要用，inspect 会报 `direction_color_excluded_hue`。

提交计划时把选定那套的编号写进 `ppt_plan` 的 `look.paletteId`，没选的几套按同样的角色写进 `look.alternatives`（各带 `id`）。用户在卡上换了一套时，修改结果带 `paletteChanged: true`，按新的 `look.palette` 改 `direction` 与 `theme`，`imagePalette.id` 换成 `look.paletteId`，重做封面后再提交计划。

用户直接给了整套配色时用 `check`，不合格会给出改动最少的版本，退出码为 1。

## 素材处理：linnya image

`linnya image` 也是 Linnya 内置命令。只用它做 deck.js 做不到的像素处理；裁剪取景（`crop`/`focus`）、调色（`adjust`）、形状遮罩（`maskShape`）、柔化边缘（`softEdge`）和投影（`shadow`）都直接写在 Image 上，导出后仍能在 PowerPoint 里改。结果写进 `assets/`，输出一行 `conversation:/assets/… 宽×高 格式 大小`，照抄路径引用。除了不带 `--save` 的 `trim`，调用 Shell 时都传 `requires_write_access: true`。

| 要做什么 | 命令 | 写进 deck.js |
|---|---|---|
| 图四周有白边、扫描黑边 | `linnya image trim assets/a.jpg` | 输出的 `crop {...}` 原样写进 Image 的 `crop`，不另存 |
| 器物、产品、人物照片要去掉背景 | `linnya image cutout assets/obj.jpg` | 透明 PNG，`fitMode: "contain"`；要投影时写 Image 的 `shadow`，影子跟着主体边缘 |
| 拓片、书法、白描、印章叠在底色或照片上 | `linnya image ink assets/rubbing.jpg [--color 1f1a17]` | 透明 PNG，墨色换成配色里的颜色 |
| 磨砂卡（卡片背后的照片是模糊的） | `linnya image frost assets/bg.jpg --aspect 16:9 --region 0.55,0.15,0.38,0.7 --radius 0.06` | 结果铺满页面（`fitMode: "cover"`，不写 `focus`）；卡片用 Frame 叠在同一位置，半透明白底、细描边 |
| 斜放的展板、屏幕、封面流 | `linnya image perspective assets/p.jpg --to 0.08,0.12,0.94,0,0.94,1,0.08,0.88` | 透明 PNG，用 `fitMode: "contain"` 放进盒子 |
| 看不准主体在图上哪里 | `linnya image grid assets/a.jpg` | 读网格图，按输出的换算写 `crop`/`focus` |
| 纸纹底、照片加颗粒 | `linnya image texture paper --size 1920x1080`；`texture grain --size 1920x1080` | 纸纹铺底；颗粒铺在照片上，用 Image 的 `transparency` 调强弱 |
| 书法、展示字体的标题 | `linnya image title assets/fonts/MaShanZheng-Regular.ttf --text 青铜时代 [--vertical]` | 透明 PNG 用 Image；SVG 段数不超过 2048、不超过 64KB 时可用 `createSvgGraphic`（`conversation_file`），放大不糊 |
| 生成的纯色底宫格切成小图 | `linnya image slice assets/sheet.png`；粘连时加 `--grid 3x3` | 每块一张透明 PNG，按输出的序号引用；先读检查图 |

- 位置和区域都按宽高的 0–1 写，量法与 `crop`/`focus` 相同。frost 的 `--region` 是卡片在页面上的位置除以页面宽高，`--aspect` 写页面比例，`--radius` 是圆角占卡片短边的比例，与 Frame 的 `borderRadius` 对齐。
- perspective 的四个角按左上、右上、右下、左下给出，是画布上的位置；画布默认和原图一样大，`--size` 可改。
- 报 `background_not_light` 说明这张不是白纸上的墨迹，照片不要用 `ink`。
- cutout 用之前读一遍检查图（左原图、右边结果叠在品红底上）：看背景有没有去干净、主体有没有缺一块。首行写了用的方法，`边缘抠图` 时多半留着投影或背景，Windows 上只有这一种；抠不干净就换一张背景简单的图，或不去背、用 `crop` 取景。版面图（字和器物在同一页）用 Vision 只会留下器物。
- title 输出的第一行是字体里写的许可，先确认能用；报 `missing_glyphs` 时按列出的字改写法或换字体。字体选择与加粗分寸见下文“书法标题字”。
- slice 输出的第一行是实测底色和块数，最后一行是检查图：所有块排在灰色棋盘格上、带同样的序号。用之前读一遍检查图，看有没有缺块、残边或被抠掉的主体。报 `background_not_uniform` 说明底不是纯色（常见是模型画了假的棋盘格），要重新生成；块数不对或元素粘连时改用 `--grid 列x行`。

### 书法标题字

字体只用来生成图片：观众的电脑没有这些字体，原生 Text 打开就会被替换。把字体文件下载到 `assets/fonts/`，用 `linnya image title` 渲染。命令输出的第一行是字体自己 name 表里写的许可，和下表或来源仓库的声明对上再用；聚合站标注的“免费商用”不算证据。没有内置许可、也找不到作者原始声明的字体不用，用户明确提供授权时除外。

| 字体 | 许可 | 特点 |
|---|---|---|
| Ma Shan Zheng（Google Fonts） | OFL 1.1 | 简体；笔画本身够粗，不要加粗 |
| Zhi Mang Xing、Liu Jian Mao Cao、Long Cang（Google Fonts） | OFL 1.1 | 简体；笔画偏细，大字可少量加粗 |
| Bakudai 莫大毛筆（max32002/bakudaifont） | OFL 1.1 | 笔画粗；以繁体和日文字形为主 |

- 粗笔字库常缺简体（如 录、风、盏），这时改写繁体形式，或整份换字体，不要一页混两种书体。
- 封面主字用 `--size 1000` 以上。SVG 放大不糊，段数超过 2048 或超过 64KB（书法字约十来个字）就用 PNG。竖写大字用 `--vertical`，逐字从上到下排；竖排标题不加标点，很多书法字体没有竖排标点的字形。
- 默认不加粗。只有细笔字体压不住版面时才加 `--thicken`，不超过 0.012（字号的 1.2%）。先把不加粗和加粗的结果并排看一次：字内的小空隙被糊上、笔画变成圆润的墨团，就退回不加粗或换字体。不要自己叠加噪点假装飞白。
- 做完放在实际背景上读图：笔画有没有糊成一团、缺字、字义是否对。

## Shell 与输出

- `fonts check` 同时给出本机安装事实 `installed` 和 PowerPoint 交付事实 `office.status`：`core` 两端都有，`cloud` 需要 Microsoft 365 或 Office 2021 及以上联网下载，`unavailable` 会被替换，`office.alternatives` 是替换方向。`fonts list` 默认列 Office 通用字体，`installedHere=false` 表示本机预览用替代字体，放映端仍是原字体。
- `inspect` 是只读命令。stdout 是一个紧凑 JSON report，运行日志在 stderr。外部 Agent 经 `plugin_cli` 调用成功后，解析回执中 `tool.payload.data.stdout` 的 JSON 字符串。`tool.content` 中的长报告可能只显示开头。
- 示意图里同一张 SVG 与多个文字标签都报 `element_overlap` 时，先检查分组。给页面声明 `slideKey`，每幅图用一个带页内唯一 `editKey` 的 Frame。先加 SVG，再把原生 Text 加到同一个 Frame，标签框完整放在 SVG 外框内，保持不旋转。只写 `createFrame()` 可能无法识别归属。见 [示例](./examples/svg-graphic.js)。
- 结合 render 复核有意叠放。标签之间撞字、局部遮挡和越界仍需检查。不要把需要阅读的标签标成装饰字来消除提示。
- `inspect` 的报告版本为 `schemaVersion: 11`。每条 `findings[]` 的 `message` 说明受影响的页、对象和检查结果，`action` 给出下一步建议。脚本按 `code`、`evidence` 和 `priority` 判断，保留 `confidence` 和 `severity`，不要解析说明文字。元素框重叠不一定遮住文字，需结合渲染图确认。
- `inspect` 返回 `buildStatus + findingSummary + rootGroups + findings`，可选源码范围查询另返回 `focus`；不返回综合分、passed 或美学 blocker，也不复制 `read_file` 已能提供的页面结构。`focus` 只给匹配节点和每页、每对范围最近节点的横纵 `gap/overlap`，不输出全页距离矩阵。先处理 P0 确定性问题，再复核 P1；P2 要结合 render 判断。`shared_source` 根因组表示多条 finding 指向同一作者源码控制点，可优先一次修正，不代表视觉规则替用户决定设计。
- `render` 会向当前 Conversation 工作目录写 JPEG 检查图，因此调用 Shell 时传 `requires_write_access: true`。经 Linnya Agent 调用时不要传 `--output`、`--overwrite` 或 `--database`。
- Shell 返回 `completed` 只表示进程已结束；仍要确认真实 process exit code 为 0。长任务若返回 process handle，用 `process` 跟进到终态。
- render 成功后，stdout 是单行 JSON，`presentation` 给出版本，`slides[]` 逐页给出 `slideNumber + locator`。把需要查看的 locator 直接交给 `read_file`，不要拼接路径。
- render exit code 非 0 或 stdout JSON 不完整时，不得猜测 locator 或继续读图片。
- 新建或整稿改版的迭代阶段可以先渲染代表页，最终 revision 应检查全部页面；页数多时用 `--from/--to` 分批。局部修改只需在最终 revision 重新渲染全部受影响页面。CLI 不保存“已经看过”的状态，Agent 必须确认截图属于当前 revision，并以 `presentation.versionId + slideNumber` 记录本轮视觉输入：同一身份最多读取一次，收齐后先汇总问题再编辑；编辑后只读取新 report 中受影响页的 locator。
- 对 `conversation:` 文本或图片使用 locator；不要传 inode、占位 offset 或绝对路径。

## 参数边界

Agent facade 明确禁止 `--database`。render 的当前版本工作集由宿主管理，因此也禁止 `--output` 和 `--overwrite`。`--width`、`--pixel-ratio` 是 render 专用；一般像素检查无需覆盖默认值。standalone CLI 才能用 `--output` 与 `--overwrite` 管理自己的显式目录。
