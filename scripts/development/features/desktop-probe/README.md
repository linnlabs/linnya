# Desktop 开发探针

前端调试与本机界面验收优先用 `pnpm -s probe`。探针运行当前 checkout 的真实 Electron、Preload、App Server 和 Vite。默认窗口隐藏，使用独立的临时 profile、Workspace、插件目录、CLI 连接文件、端口和 Vite 缓存。可以和同一目录的 `dev:electron` 同时运行。

需要 macOS、Node 24 和已安装的工作区依赖。`up` / `restart` 与 `start:electron` 使用同一份[由构建入口派生的 Desktop 产物清单](../../../build/definitions/desktopDistOutputs.mjs)，覆盖 Main、Preload、测量 Worker 及其 Preload 和 HTML、Host 任务 Worker、App Server 启动入口和 Backend、沙箱与命令进程（含本机平台包）。探针逐一比对产物与源码，任一产物缺失或比源码旧都需要重建，单独重建 Backend 不能让旧 Worker 通过检查。

探针还检查 Headless Node 运行时的 `extraResources/headless-node-runtime/<平台>/<架构>/runtime-manifest.json` 是否存在（下载中断时主产物已经生成，只缺这份清单，再次启动会因 ENOENT 失败），并检查磁盘插件声明的 `linnya.development.requiredOutputs` 是否齐全且不早于源码；插件的源码输入包含插件包自身（含 `.vue`、`.css`、静态资源与 `src/renderer/`，因为出图 Worker 与插件界面产物会直接打包这些文件）、该插件在 `package.json` 中直接或间接依赖的工作区共享包（如 `@linnya/markdown-document-core`、`@linnya/document-preview`、`@linnya/renderer-ui`、`@app/schemas`）、插件公共构建胶水与 `src/plugin-sdk/backend`，以及依赖安装标记，只排除 `.md`、测试与 `docs/`。开发模式的 backend 与出图 Worker 实际从插件工作区 `packages/plugins/<id>/dist` 加载，`extraResources/plugins/<id>` 只作为 seed 和“从随包重装”的来源，因此两份产物分开检查（先保证全部工作区插件产物新鲜，再检查随包副本）。没有声明 `requiredOutputs` 的开发插件不参与这项插件产物检查。工作区构建产物缺失或过期时会先运行 `pnpm run dev:electron --build-only`；随包副本缺失或过期时，默认会在构建锁内运行 `pnpm run package:plugins:official` 与 `pnpm run prepare:extra-resources`，后者按完整官方插件集重置 `extraResources/plugins`，清掉孤儿副本后重新生成；只有重建后仍不新鲜才报 `BUILD_STALE`。`--mode bundled` 时整个 `extraResources/plugins` 缺失（且未用 `LINNYA_PROBE_BUNDLED_PLUGIN_ROOT` 指定替代目录）也按随包副本缺失处理，先生成再启动；否则 Desktop 会缺少随包插件，旧资料里的插件因不在可信装配清单而让启动失败。显式 `--no-build` 保持只读并直接报告 `BUILD_STALE`。结果的 `build` 报告是否重建、原因与耗时，构建输出写入当前 worktree 探针临时目录的 `build.log`。同一 worktree 的多个实例同时启动只构建一次。宿主 Renderer（`apps/renderer/`）、文档和测试文件不触发重建，由 Vite 热更新（`CI` 环境下探针关闭 Vite 文件监听，避免新建检出的文件系统元数据扫描在中途触发整页重载）。复用已运行的实例时只提示 `buildStale`，用 `restart` 载入新构建。Renderer 与 Backend 产物不同步导致 RPC 被拒时，启动立即失败为 `BUILD_MISMATCH`，不等超时。重启保留 Workspace 和 profile，并优先复用 Renderer 端口。端口被其他进程占用时 Vite 会选新端口，依赖 origin 的界面偏好会按新页面初始化。

## 从快照到回归

1. `pnpm -s probe up --size 1400x900` 启动或复用当前 worktree 的 `default` 实例。就绪以首屏出现且 Renderer 插件加载结束为准，加载失败时结果带 `pluginLoad: "failed"`。启动按阶段计时：Vite、Electron 进程、调试端口、Renderer 连接与 Desktop 就绪各有上限（`definitions/probeContract.mjs` 的 `probeStartupStageMs`），超时报出是哪一步；`up` 的总等待由这些上限相加，不会比看管进程先放弃。用 `--name <实例>` 并行验证其他场景。结果中的 `viewport` 是启动时实测的内容区尺寸。如果窗口最小尺寸等约束调整了请求值，`sizeAdjusted` 为 `true`，原请求保存在 `options`。
2. 已知 ID 时用 `pnpm -s probe open <ID>` 直接打开对话、文档或项目，省去在界面里逐层寻找。`pnpm -s probe snapshot --grep 设置` 只看相关几行；知道文字时目标直接写 `text=设置`。按返回的 `@n…` 执行 `click`、`hover`，或用 `shot @n… --pad 8` 截取局部。页面刷新后重新取引用。
3. `pnpm -s probe wait --selector '.project-overview' --state visible` 等业务条件成立。看动画结束画面用 `wait --settle`，看过程用 `record`。
4. 拖动验收用 `drag --by 80,0 --steps 8 --sample '<求值表达式>' --expect-follow x`。表达式返回分隔线或目标的 CSS 像素坐标，探针比较每一步的值与指针位移。
5. `pnpm -s probe logs --level error` 查看 Renderer 报错。验证完成用 `stop` 保留日志和截图，或用 `stop --clean` 回收整个探针实例；忘了清理也不会无限堆积，见下文“实例回收”。

`pnpm -s probe` 每次输出一行 JSON。失败返回非零退出码与 `error.code`、`message`、必要时的 `hint`；命令或选项写错时 `hint` 给出最接近的写法（如 `list` → `status --all`、`screenshot` → `shot`）。非零退出却没有任何输出时，是 pnpm 在探针启动前发现依赖与 lockfile 不一致（`-s` 吞掉了提示，见[构建与测试](../../../../docs/development/build-and-test.md#2-安装与启动)），先运行 `pnpm install --frozen-lockfile`；探针判断产物新旧只比对源码，不比对依赖。截图、完整快照和录制数据用 `artifacts[].path` 打开。短命令可直接用 `node scripts/development/features/desktop-probe/bin/probe.mjs`，省去 pnpm 启动时间。

## 命令

| 命令 | 用法 |
| --- | --- |
| `up` / `restart` | `--name <实例>`、`--window hidden\|inactive\|visible`、`--mode dev\|bundled`、`--size 1400x900`、`--no-build`。默认 `dev` 加载当前工作区的开发插件。`restart` 保留原实例，找不到会话、Workspace 或 user-data 时返回 `NOT_FOUND`。清空数据须先停止实例，再用 `up --fresh`。 |
| `up --explore` / `restart --explore` | 启用探索模式。Main 记录系统打开与原生弹窗请求，独立的 Vite 实例在 Vue 模板上标记源码位置。读取用 `effects`、`source-ledger` 和 `discover`。用法与拦截清单见[入口探索](./exploration.md)。 |
| `effects` / `reply-message-box` | `effects [--since <cursor>]` 读取探针系统调用。用 `up --message-boxes manual` 或 `restart --message-boxes manual` 让带父窗口的消息框等待作答，再用 `reply-message-box <id> <按钮编号>` 选择按钮。 |
| `seed s2\|s4\|editor\|chat\|slides\|canvas\|base` / `explore sidebar\|overview\|settings\|editor\|chat\|slides\|canvas\|base` | 用唯一 `--name` 创建停止的合成种子，或用 `--from <种子名>` 分叉执行专项检查和可见入口遍历。用 `--max-actions` 和 `--max-seconds` 限制整个试点。输出覆盖账本、文案候选、逐状态整窗 PNG 和分组索引。见[入口探索](./exploration.md#最小-l0-试点)。 |
| `LINNYA_PROBE_BUNDLED_PLUGIN_ROOT=<目录> up` | 用指定目录代替 `extraResources/plugins` 作为随包插件来源，验收不随包分发的插件（例如从插件市场远程安装）。目录结构与 `extraResources/plugins` 相同；配合 `LINNYA_DEV_PLUGIN_CATALOG_*` 与 `scripts/e2e/plugin-remote/serve-dev-plugin-catalog.mjs` 使用。 |
| `up --clone-data <目录>` | 停止状态下把一份 Linnya 数据目录（含 `workspace/workspace.sqlite`，如 `_dev_data`）以 APFS 写时复制克隆进实例，替换实例原有 Workspace；归 AppData 根的会话附件与受管图片（`ConversationAttachments/`）、`config/`、`skills/` 和开发数据状态文件放进实例的 `_dev_data/`，引用图片的文稿才能打开。同卷克隆瞬时完成，几乎不占空间。只读源目录，不打开源库。源目录必须与目标 Workspace、AppData 目录彼此独立。搭配 `--fresh` 时还要与整个目标实例目录彼此独立。清理前会检查目录及其真实路径，相同或互相包含都会拒绝启动。跳过基准结果、对话工作目录、日志、缓存与运行锁。模型凭据在 Electron profile 里，不随数据克隆，克隆实例里用户配置的模型显示缺少凭据；需要真实模型的 Agent 试跑在日常开发实例里做。源库正在写入时在副本上做 `quick_check`，不一致则报 `CLONE_INCONSISTENT`。 |
| `open` | `open <ID>` 只读查询实例数据库，识别对话、文档或项目，再通过 Vite 取 Renderer 正在使用的导航端口打开，与用户点击走同一条链。`open assistant` 回到 Linnya 助手，`open <ID> --overview` 打开该对象所在项目的概览。仅 `--mode dev`。 |
| `status` / `stop` | `status --all` 列出当前 worktree 的实例。状态含 CDP、Vite、API 端口、日志位置和 `workspaceDb`（实例 Workspace 数据库，只读核对数据时用；`up` 结果里也有）。停止会先关 Desktop 再关 Vite。 |
| `prune` | `prune [--older-than <天数>] [--dry-run]` 手动回收当前 worktree 的旧实例，规则与 `up` 的自动回收相同，默认 3 天；`--dry-run` 只列出将回收的实例、归档与锁文件，不改动。作用于整个 worktree，不接受 `--name`。输出一行 JSON：`removed`（实例、闲置天数、占用字节、归档路径）、`kept`（保留原因 `recent` / `running` / `lock-held` / `starting` / `target`）、`expiredArtifacts`、`staleLocks`、`reclaimedBytes`、`errors`。 |
| `snapshot` / `shot` | `snapshot --within @n25 --all --max-lines 100 --json`。`--grep <文字>` 按名称和值过滤（不分大小写，含正文），`--role button,link` 按角色过滤，两者只保留命中项及其祖先链。截图接受引用、`--selector <css>` 或 `--clip x,y,w,h`，支持 `--pad`、`--device`、`--jpeg`。默认 1× CSS 像素。`timing` 分别报告等待画面稳定和 CDP 抓取的耗时。 |
| `fonts` | `fonts @n25 text=workspace` 返回每个目标的声明字体栈、字号字重与 Chromium 实际排版字体（`CSS.getPlatformFontsForNode`）。首个具名字体未生效时 `firstDeclaredUsed` 为 `false`，常见于字体名写错或系统匹配不到。 |
| `click` / `dblclick` / `hover` | 目标为 `@n25`、`text=<文字>`、`--selector <css>` 或 `--at x,y`。`text=` 取直接含该文字的可见元素，文字被拆成多段时取包含它的最内层可见元素；多个命中时依次优先文字完全相同的、指针点得到的、弹出层（菜单、列表框、对话框、fixed 层）里的。仍分不出就报 `AMBIGUOUS_TARGET`，`hint` 列出候选的 `@n` 引用，不静默挑第一个。选择器和引用会检查可见性、位置稳定和命中。坐标用于明确指定像素位置。 |
| `type` / `press` | `type '中文' [@n25]`，`press Meta+A`、`press Escape`、`press Shift+F10`、`press ContextMenu`（菜单键）。macOS 编辑快捷键支持 `Meta+A/C/X/V/Z` 和 `Shift+Meta+Z`。标点按美式键盘发送：`press ?`、`press Meta+[`，加号写在末尾 `press Meta++`；要 Shift 才打得出的字符自动补按 Shift。复制、剪切和粘贴使用系统剪贴板。 |
| `drag` / `scroll` | `drag <目标> --by=80,0` 或 `--to <目标>`。支持 `--sample`、`--expect-follow x\|y`、`--tolerance 2`，`--modifiers Alt`（可写 `Alt+Shift`）整段按住修饰键，用来验 Alt 拖动复制这类手势。`scroll <目标> --dy 400`。 |
| `wait` / `eval` / `reload` | `wait --selector <css> --state attached\|visible\|hidden\|detached`，或 `--text`、`--expr`、`--settle`。`eval` 的表达式在 Renderer 执行，返回 JSON 值；`eval --main` 在 Electron Main 执行（命令行 API 提供 `require`），用来造窗口尺寸、全屏事件等 Renderer 碰不到的条件。Main 调试口与 CDP 一样只在本机回环开随机端口。`reload` 与启动用同一个就绪判定：首屏出现且插件加载结束才返回，之后可以直接 `open` 插件文档。 |
| `logs` | `--source renderer\|desktop\|vite\|supervisor`、`--level error\|warn`、`--since <cursor>`、`--grep <文字>`、`--limit 50`。资源加载失败的日志附带 URL。重启会开启新日志，旧 cursor 需重置。 |
| `record curve` | `record curve --target '.menu' --props opacity,width --duration 800 -- click @n25`。逐帧取计算样式及包围盒，曲线时间从开始采样算起，数字属性附时长、进度、超调与单调性。 |
| `record frames` | `record frames --target '.menu' --at 0,40,80,160,300 -- click @n25`。动作完成后逐帧等候 CSS/WAAPI 动效，最多 300 ms。捕获后暂停目标动效与页面脚本，按指定时间截图再恢复，框架的收尾定时器随页面继续执行。用设备像素原图计算每帧哈希，避开 Chromium 缩放半像素边缘时的舍入差异。哈希只在设备像素比相同时比较，输出拼图按尺寸上限缩放。动作后才挂载的菜单用 CSS 选择器。JS 驱动的变化用曲线。 |
| `fixture project-overview` / `fixture perf-regression` | 通过该实例的开发 CLI 生成独立项目与文档。`project-overview` 含嵌套目录、Markdown 和 Slides；`perf-regression` 含顶层 Markdown、Canvas 与 Slides，用于冷启动与首开/二开回归。 |
| `fixture update-state <状态>` | 把一份按 Main 合同造的更新快照写进 Renderer 的 update store，等标题栏更新入口出现或消失。状态与 `AppUpdateStatus` 同名：`idle`（没有更新）、`available`、`downloading`、`paused`、`failed`、`ready`、`installing`。探针关闭了更新检查，Main 不会推送覆盖；`reload` 后回到 Main 的真实状态。 |
| `accept overview` | 自动启动新的隐藏隔离实例，验收知识库导航、项目概览、菜单定格、逐步列宽与 Slides 打开。自动保存截图、采样、步骤、断言及进程清理结果，成功后清理实例。输出 `manifest` 为独立的验收清单。它覆盖这条业务链，不代表所有界面或发布验收通过。 |
| `accept settings-transition` | 在隔离窗口录制设置弹窗进出场，检查中间帧与离场节点清理，保存两张时间拼图。 |
| `accept sidebar-toggle` | 在隔离窗口点左侧栏按钮收起、展开，以及收放途中约 120ms 反向，逐帧（rAF）读侧栏右缘、标题栏侧栏延伸右缘与正文左缘，任一帧相差超过 1px 即失败；每种情况的逐帧数据存入证据。再设成有更新入口，各收放一次 500 与 260 的侧栏，每帧绘制后读标题栏主窗格左缘：不能盖住入口，也不能走回头路或停下再动一次。读的是主线程几何，合成线程上的领先只能靠录屏逐帧看。随后打开夹具 Markdown，检查编辑焦点：编辑器里有光标时鼠标点按钮，焦点和光标留在原处、接着用真实按键敲的字（含空格）落在原处；焦点不在编辑器时不被拉进编辑器；键盘聚焦按钮后空格、回车都能收放，焦点留在按钮上。 |
| `accept suggestion-menu` | 随输入弹出的建议菜单：对话 @ 引用、编辑器 @ 文档引用、斜杠菜单和文献引用（`[@`、`[^`、`\cite`），约 2 分钟。敲触发字符前就开始逐帧（rAF）记录新弹层里每个元素的透明度与位移，整棵弹层只允许一层在动，外壳一出现就在最终位置，左缘对齐触发文字；场景自己再给外壳叠一层淡入，确认判定会失败。随后用真实按键检查：焦点留在输入处，方向键移动高亮，接着敲字筛选，回车选中并清掉触发文字，Esc 关闭后接着敲字不再弹出，点别处（编辑器的菜单含编辑器以外）关闭；鼠标停在菜单将要出现的位置再打开，仍高亮第一项、回车选中第一项，按方向键滚动时高亮不被停着的鼠标带走，画底色的始终只有高亮那一行；连续敲字期间再逐帧记录候选数和高度，菜单不能缩成空或重播进场；没有匹配时有提示，编辑器里回车照常换行。文献引用只有一项，查进场、关闭，以及开在停着的鼠标下面时回车能打开引用面板。 |
| `accept header` | 标题栏几何不变量扫描：对话页与文档页 × 窗口 1400/980 × 非全屏/全屏 × 中/英文 × 更新入口无更新/下载中/重启更新/正在重启 × 侧栏收起与 200–500 七档，共 448 组，约 3–4 分钟。每组读元素矩形判定：左侧按钮、更新入口、标题和右侧按钮互不重叠；不伸进分隔线拖动热区；三点命中不被遮挡（禁用控件被自己的 `.tooltip-trigger` 外壳接住算命中，见 [HoverTooltip](../../../../packages/renderer-ui/src/features/feedback/styles/HoverTooltip.css)）；按钮处在非拖动区，右侧透明层不会把左侧按钮和更新入口重新划入窗口拖动区，空白处仍可拖动；更新按钮文字不截断、标题截断时至少露出 3 个字宽；不压到窗口按钮；动画结束后连续 5 帧测量不变才开始判定（标题栏位置逐帧实测，移动时不一定有动画在运行），一直停不稳也算失败。失败列出每组条件与涉及的元素和像素，并附该组标题栏截图。全屏由 Main 发出系统全屏事件、经产品自己的处理器通知 Renderer，隐藏窗口不真的进入全屏；真实全屏动画和原生窗口按钮仍走 macOS 真机验收。 |
| `accept perf` | 隐藏窗口冷启动与首动效性能回归场景：在隔离数据实例上记录冷启动各阶段耗时、首帧与 `linnya:startup:*` 标记/测量；开发态测量前先在 Node 侧经 Vite 预热场景模块转换缓存（不加载进 Renderer，冷编译耗时作为无预算信息单列）；复用 `dev-recording` 的 LoAF 与 V8 采样归因（仅交互期间挂载，不留常驻录制），测量设置弹窗冷开、左侧栏首次/二次收放及 Canvas/Slides 首开与二开；跑完后读取 `window.__LINNYA_PERF__` 统一收集口并按既有 Host/插件预算定义输出结构化 JSON 与 `perf` 门结论（超预算时返回 `PERF_BUDGET_EXCEEDED` 并退出非零，同时保证清理全部自有进程）。 |

`--name` 适用于每条命令。负数参数使用等号，如 `--by=-60,0`。默认隐藏模式仍使用真实页面绘制和 CDP 可信输入。探针主窗口禁用 Electron 后台绘制节流，保证长时间隐藏后仍能快速抓图。隐藏和 `inactive` 模式会模拟应用收到的窗口焦点通知，悬停提示可用，系统前台应用保持不变。`--window inactive` 适合人眼旁观，`visible` 允许正常激活窗口。系统菜单、原生对话框、输入法候选窗和系统拖放需走对应的桌面验收。

直接启动 Electron 的[项目导航验收](../../../../docs/development/acceptance-scenarios.md#首批场景)与看管器共用 [窗口引导](./infrastructure/probeBootstrap.mjs)。普通隐藏探针在 macOS 下使用 `accessory`。项目导航需要核对 LaunchServices 进程身份，因此用 `keepAppIdentity` 保留标准程序身份，仍隐藏窗口并采样检查系统前台进程。

隐藏窗口也会采用所在显示器的色彩配置，截图后再转回 sRGB 会留下舍入误差。共用窗口引导在 Electron 启动时用 `--force-color-profile=srgb` 固定所有探针窗口的合成色彩空间，确保换屏后可逐像素比对。日常开发、正式应用和只读附着的既有窗口沿用系统配置。跨次比对请用新启动的隔离探针，不能混用附着截图。

## 实例回收

`stop` 默认保留实例的全部隔离数据（Workspace 副本、Qdrant、user-data、Vite 缓存、日志、artifacts），便于复盘；一个实例常有数百 MB 到 1 GB。为避免旧实例无限堆积，`up` 启动前会顺带回收**当前 worktree** 里的旧实例。带 `--clone-data` 时跳过本次自动回收，以免误删用作克隆源的旧实例。也可用 `prune` 按同样规则手动回收。

- **回收对象**：已停止、且距最近一次使用超过 3 天的实例。最近一次使用取 `last-used` 标记、`stoppedAt`、`startedAt` 中最晚的一个。其他 worktree 的实例不在回收范围（实例目录按 worktree 路径分开）。
- **保留条件（不动）**：会话里登记的看管器、Desktop、Vite 或子进程身份仍存活；任一进程的命令行仍指向该实例目录；生命周期锁被持有（正在 `up` / `stop`）；看管进程正在发布启动身份；本次 `up` 要启动的实例。这些检查与 `stop` 判断归属用同一套进程身份（`ps` 启动时间加命令行）与 SQLite 文件锁，并且在取得该实例的锁之后才读进程表，所以检查与删除之间不会有人启动它。进程状态无法确认（例如读进程表失败）时保留实例。
- **保留证据**：删除实例前把它的 `artifacts/`（截图与验收证据，体积很小）移到同一实例根目录下的 `_artifacts/<实例名>-<日期>/`；归档失败则不删这个实例。归档保留 30 天，到期由下一次回收清理。验收记录里写的 `<实例>/artifacts/` 路径在回收后改到这里找。
- **无主锁文件**：没有实例目录、也没有人持锁的 `*.lock.sqlite`（例如 `stop --clean` 之后留下的）一并清理；共享的 `build.lock.sqlite` 与近期创建的锁文件不动。
- **失败不影响启动**：自动回收出错只在 `up` 结果的 `pruned.errors` 里报告；有变化时 `up` 的输出多一个 `pruned`（回收的实例名、字节数、清理的归档与锁数），没有变化时输出不变。

## 归属与测试

常驻看管进程保存状态、Renderer 日志和进程身份，CLI 每次临时连入。Vite 单独运行，因为它的信号处理会结束所在进程。Desktop 以本次启动的就绪日志为准，CDP 只开放本机回环。停止只向探针记录且身份匹配的进程发送信号。Desktop 收到停止信号后先把 localStorage 等写盘，再按正常退出流程关闭，重启后界面偏好仍在。30 分钟没有命令时实例自动退出。Desktop 以退出码 75 结束表示请求重开（后台服务意外停止后的自动重开，见 [App Server Health](../../../../src/electron-main/app-server-health/README.md#谁来重开)）：看管器保留 Vite，重新启动 Electron，状态里的 `relaunches` 加一，上一份 Desktop 日志另存为 `desktop.log.before-relaunch-<N>`。重开时正在执行的命令会报 CDP 连接已关闭，等 `status` 回到 `ready` 再继续。临时目录只对当前用户开放，CDP 可被同一台机器上的其他进程访问，应用仅供开发验证。

看管器意外退出后，`stop` 会清理身份匹配的 Electron、Vite 和已记录的子进程，`up` 也可清理后复用原隔离数据。启动和停止由 Node 内置 SQLite 的文件锁互斥，持锁命令退出后由系统释放。旁边的 `*.lock/owner.json` 记录持锁 PID 与启动时间，强制退出留下的记录会在下次接管时更新。

- `pnpm run test:desktop-probe` 运行输入合同、隔离边界、探索模式和实例回收（假实例目录、真实进程身份与 SQLite 锁）检查，再跑玩具 Electron。验收含可信点击、中文输入、编辑快捷键、逐步拖动、延迟两帧的过渡、定格一致性、监听读取、悬停发现、看管器强杀及锁接管。
- `pnpm run test:desktop-probe:real` 在真实 Linnya 验证知识库跳转、项目夹具、真实筛选菜单定格、设置提示、逐步列宽、Slides、实际窗口尺寸和异常退出后的进程清理。两次启动默认都隐藏窗口。需要验证小窗口显示但不抢焦点时，追加 `--inactive`。
- `pnpm run test:desktop-probe:idle` 让真实隐藏实例空闲 10 分钟，验证帧率、定时器和截图。
- `node scripts/development/features/desktop-probe/acceptance/model-retention.acceptance.mjs` 在隐藏实例注册合成模型，核对重启保留凭据、缺凭据时模型仍在但不可用、重启不能清空或重建已回收的实例。只检查凭据文件是否存在，不采集内容。
- 场景脚本复用 CDP 与动作模块。交互回归继续走真实应用的正式导航、读写和持久化合同。
- 由页面发起关窗的场景使用 [requestWindowClose](./infrastructure/cdpClient.mjs)。Main 可能在 CDP 回执送达前销毁页面，只有已发出的关窗请求允许对端先断开。场景仍须在清理前独立验证 Desktop 正常退出，重启场景还要核对恢复后的界面。普通求值、发送前断连、主动断开、协议错误和超时仍报错。

探针位于开发脚本层，产品代码与安装包不依赖它。Electron 升级时先跑玩具验收检查窗口拦截、调试协议与截图行为。

### 原生消息框

隐藏探针、探索模式或显式传入 `--message-boxes` 的探针会模拟 `dialog.showMessageBox`。默认选择取消按钮。隐藏探针即使没有启用探索模式，也会记录消息框请求和结果。需要读取内容后再选按钮时，启动或重启实例并传 `--message-boxes manual`。

1. `pnpm -s probe up --name recovery --message-boxes manual` 启动隐藏实例。触发消息框后运行 `pnpm -s probe effects --name recovery`。
2. 找到 `dialog.showMessageBox` 记录。带父窗口时，`args[0].windowId` 是父窗口编号，`args[1]` 包含类型、标题、正文、说明和按钮。按 `buttons` 的顺序从 0 编号，运行 `pnpm -s probe reply-message-box --name recovery <id> <编号>`。
3. 再读 `effects`，同一个 `id` 的 `dialog.showMessageBox.result` 会记录结果和按钮编号。手动选择为 `answered`，默认取消为 `canceled`。若应用通过 `AbortSignal` 撤回，结果为 `aborted`，返回取消按钮编号，迟到的作答会被拒绝。

无父窗口的消息框在手动模式下也自动取消，启动失败时可以直接退出。用 `restart --message-boxes cancel` 恢复自动作答。本文的模拟只用于隔离探针会话。

`node scripts/development/features/desktop-probe/acceptance/renderer-recovery.acceptance.mjs` 在真实隐藏实例中连续触发两次渲染进程崩溃，读取恢复消息并选择重新加载，再验证窗口恢复响应时撤回消息框。标准输出包含事件与消息框记录。

业务回归按[业务验收入口](../../../../docs/development/acceptance-scenarios.md)选取，不用重复创建执行框架。

`accept` 使用[验收证据协议](../../../test-runner/features/acceptance-evidence/README.md)。设置
`ACCEPTANCE_EVIDENCE_DIR` 可将附件交给外部验收运行器；未设置时输出到独立临时目录。
截图、定格与步骤在 `stop --clean` 前保存，失败时保留实例数据并尝试追加现场截图；两种结果都结束自有进程。
`accept` 始终新建自己的实例，不接受 `--name`，不会复用当前调试会话。
扩展业务场景时复用 `acceptance()` 和 `evidence.check()`，把真实断言放入具名步骤，将测试和外部夹具列入 testFiles。

交付跨次比对的画面时，先等业务状态稳定，再用 `acceptance` 返回的 `screen` 指定画面名和 `shot` 的元素参数。它等待字体加载，检查截图的稳定结果，以 `screen:画面名` 保存附件。基线比对与人工确认由[前端套件](../../../e2e/README.md)负责。临时排查仍用 `shot`。
不要把动作执行成功等同于用户行为正确，也不从页面截图推断数据库写入成功。

## 只读附着日常 dev:electron 会话

`pnpm run dev:electron` 启动时只在 `127.0.0.1` 开一个随机 CDP 端口，并把端口与 Renderer 地址写进本实例 profile 的 `_dev_electron/runtime/dev-attach.json`（会话结束即删除；`LINNYA_DEV_INSTANCE_ROOT` 覆盖时一起移动）。主窗口 Renderer 控制台同时按天写入 `_dev_data/logs/renderer-YYYY-MM-DD.jsonl`，格式与探针实例的 `renderer.jsonl` 相同。

在同一 worktree 加 `--attach` 即可只读查看用户正在用的会话，不接管、不重启、不关闭：

| 命令 | 用途 |
| --- | --- |
| `status --attach` | 端口、Renderer 地址、日志路径 |
| `snapshot --attach` / `shot --attach` | 当前界面快照与截图（产物在 `_dev_electron/runtime/probe-attach/artifacts`） |
| `eval --attach '<表达式>'` / `wait --attach …` / `fonts --attach …` | Renderer 只读求值与等待 |
| `logs --attach [--level error] [--grep …]` | 主窗口 Renderer 控制台 |

点击、输入、拖动、重载、打开对象、启停等会改动用户会话的命令不接受 `--attach`，`eval --main` 也不开放；需要操作时在隔离实例里复现（`pnpm -s probe up --clone-data _dev_data`）。CDP 端口任何本机进程都能连接，所以只在源码开发会话开放，打包产物不开。已在运行的旧会话要重启一次才会写出附着信息。

源码探针默认不触发定时任务。`pnpm -s probe up --scheduled-tasks` 在该隔离实例传入 `LINNYA_SCHEDULED_TASKS=1`。请用合成任务与脚本模型验收。

`up` 和 `restart` 接受 `--scheduled-tasks-clock` 与 `--scheduled-tasks-timezone`，例如 `pnpm -s probe up --name schedule-clock --scheduled-tasks --scheduled-tasks-clock 1997-01-01T09:00:00+08:00 --scheduled-tasks-timezone Asia/Kathmandu`。时钟从指定 ISO 时刻开始随真实时间前进，也可传 `offset:+2y`。

运行中用 `pnpm -s probe scheduled-clock --name schedule-clock --clock system --timezone Europe/London` 改注入值并立即检查。两项可分别设置，`system` 恢复系统来源。每个测试场景可用独立实例，避免把前跳后的记录留在下一个场景里。

## 查开发窗口的手动录制

日常 `dev:electron` 主窗口用 `Control + Option + Command + R` 开停。开发启动器仅在录制期间安装被动动作和性能观察器，停止时解除；`--attach` 命令继续遵循上面的只读边界。Agent 可在 Desktop 退出后使用以下命令。

- `pnpm -s probe recordings list` 按时间列出当前开发实例的录制。
- `pnpm -s probe recordings show latest` 或 `show <编号>` 查看清单、动作、相邻计时和采集健康信息。
- `pnpm -s probe recordings frames latest --around '#1' --span 240 --clip 0,0,300,200` 生成真实画面的时间拼图。`--around` 也接受相对毫秒。既有 `record curve` 和 `record frames` 用于驱动或定格已知动画。

文件格式、保留期限与卡顿归因见[开发窗口录制](../dev-recording/README.md)。
