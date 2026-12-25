# 探针入口探索

用 `pnpm -s probe up --name surface --explore` 新开隐藏实例，或用 `restart --explore` 为已有实例开启探索模式。Main 在应用代码加载前安装拦截，包括 Renderer 尚未出现的启动失败和麦克风授权请求。此模式通过探针引导和专用 Vite 进程注入。日常开发启动、普通探针和正式构建沿用各自的入口。

## 读取入口和系统调用

| 命令 | 结果 |
| --- | --- |
| `pnpm -s probe source-ledger` | 扫描工作区里 Git 管理或未忽略的 Vue 单文件组件，列出 `v-on`（含 `@`、动态事件名、对象绑定）和 `v-model`。每个模板元素的 `id` 由仓库相对路径、模板元素路径和绑定事件组成。行列与修饰符用于定位。 |
| `pnpm -s probe discover --name surface [--within <CSS>]` | 读取标记 `sourceIds`、Chromium 实际注册的 `listeners` 和原生控件。每个候选附无障碍名称、角色、禁用、可见、入视口与中心命中状态。源码标记和实际监听可分别为空。挂在 document 和 window 上的监听单独返回。 |
| `pnpm -s probe discover --name surface --hover '.tree-item' --max-hovers 20` | 先扫描，再逐个对当前可命中的匹配元素派发可信鼠标移动，重新扫描并返回相对初始状态出现的候选。结果列出初始可悬停数量和实际扫描项。默认最多扫描 20 项，执行后指针停留在最后一项。 |
| `pnpm -s probe effects --name surface [--since <cursor>]` | 每次返回读取到的系统调用、参数、调用时间、Main PID 和新光标。光标在同一实例重开后仍可续读，`up --fresh` 从新日志开始。记录在实例的 `logs/effects.jsonl`，含本地路径和外链参数。 |

编译器和底账共享同一套 Vue AST 规则。`v-for` 克隆同一个元素时共用源码 ID。原生元素直接带属性，组件使用处由 Vue VNode 钩子给组件的单个根元素补标记，组件内部元素和外部使用处的标记可并存。多根组件、Teleport 根、插槽与结构性 `template` 可能只有底账来源。仅从实际监听发现的元素也保留，供后续区分来源缺失和运行路径未到达。

模板路径使用从根到节点的标签名及同标签兄弟序号，跳过文本和注释。空行、格式调整、脚本收缩及绑定顺序变化保留身份，因此跨提交对账直接匹配 ID。改了模板层级、同标签相邻项的顺序或文件名时，源码身份可能变化，需结合两侧可观察的控件及业务路径确认。行列保留给人工定位。

当前扫描范围是 Renderer 主文档的普通 DOM。运行时的 CSS 路径和命中坐标用来操作当前页面，切换视图后重新发现。声明式菜单的选项身份由菜单模型提供，同一位置多次渲染时仍需按选项身份对账。随包或已编译为产物的插件视图通过监听发现，只有由探针 Vite 从源码编译的视图带标记。

## Main 系统调用清单

Shell API 记录请求后按 Electron 的成功返回形状完成。原生打开和保存按取消返回，确认框按调用方的 `cancelId` 返回。父窗口重载只记录窗口 ID 和选项，避免序列化原生窗口对象。

| 业务入口 | 源码 | 探针行为 |
| --- | --- | --- |
| 打开外部链接 | [Shell IPC](../../../../src/electron-main/ipc/handlers/system/shell-ipc.ts) | `shell.openExternal`，记录 URL |
| 在文件管理器显示路径 | [Shell IPC](../../../../src/electron-main/ipc/handlers/system/shell-ipc.ts) | `shell.showItemInFolder`，记录路径 |
| 打开后台日志目录 | [后台状态 IPC](../../../../src/electron-main/ipc/handlers/system/app-server-health-ipc.ts) | `shell.openPath`，记录路径 |
| 打开 OAuth 授权浏览器 | [外部授权浏览器 port](../../../../src/electron-main/desktop-capabilities/external-authorization-browser/createElectronExternalAuthorizationBrowserPort.ts) | `shell.openExternal`，记录 URL |
| 后台请求定位文件 | [文件定位 port](../../../../src/electron-main/desktop-capabilities/file-reveal/createElectronFileRevealPort.ts) | `shell.showItemInFolder`，记录路径 |
| 选择文件 | [导出 IPC](../../../../src/electron-main/ipc/export-handlers.ts) | `dialog.showOpenDialog`，共用有父窗口和无父窗口的入口 |
| 选择目录 | [导出 IPC](../../../../src/electron-main/ipc/export-handlers.ts) | `dialog.showOpenDialog`，同一入口记录目录选择选项 |
| 为插件导出产物选择路径 | [导出 IPC](../../../../src/electron-main/ipc/export-handlers.ts) | `dialog.showSaveDialog`，取消 |
| 网页或图片的下载链接 | [系统副作用拦截](./runtime/interceptDesktopEffects.cjs) | 在 `will-download` 取消下载，仅记录请求，避免写入系统下载目录 |
| 保存文本文件 | [导出 IPC](../../../../src/electron-main/ipc/export-handlers.ts) | `dialog.showSaveDialog`，取消 |
| 导出 PDF | [导出 IPC](../../../../src/electron-main/ipc/export-handlers.ts) | `dialog.showSaveDialog`，取消 |
| 选择图片文件 | [媒体 IPC](../../../../src/electron-main/ipc/handlers/system/media-ipc.ts) | `dialog.showOpenDialog`，取消 |
| 选择并嵌入图片 | [媒体 IPC](../../../../src/electron-main/ipc/handlers/system/media-ipc.ts) | `dialog.showOpenDialog`，取消 |
| 界面无法回答时确认关闭 | [窗口管理](../../../../src/electron-main/window-manager.ts) | `dialog.showMessageBox`，默认返回「返回应用」，可在带父窗口时启用[手动作答](./README.md#原生消息框) |
| 启动失败后的处理选择 | [应用生命周期](../../../../src/electron-main/app-lifecycle.ts) | `dialog.showMessageBox`，返回「退出」 |
| 主窗口未聚焦时发布系统通知 | [桌面通知](../../../../src/electron-main/desktop-capabilities/desktop-notice/createDesktopNoticeDelivery.ts) | `Notification.show`，记录调用后关闭通知对象 |

同一引导还拦截应用生命周期的 `dialog.showErrorBox`（启动失败确认框自身报错时）和 macOS 的 `systemPreferences.askForMediaAccess`（返回拒绝）。

探索实例的 Electron 和子进程使用实例目录内独立的 `home/`。外部 Agent 安装可以写入该目录。技能安装夹具只建立合成 Agent 配置目录。原生 Main 复制诊断时只记录写入请求。Renderer 在 preload 中替换 Web Clipboard API、编辑快捷键和 `execCommand` 的复制、剪切及粘贴。日志只记录操作名。每次页面载入都有独立的模拟剪贴板，包含操作系统数据或依赖系统及跨应用粘贴的动作应排除。用 `node scripts/development/features/desktop-probe/acceptance/exploration-isolation.acceptance.mjs` 跑隐藏验收，检查合成技能写入、复制、剪切与粘贴，同时确认系统剪贴板变化计数。

OAuth 流程可能在请求打开浏览器后继续等回调。要探索完整授权业务需使用受控回调夹具。真实系统浏览器、Finder、原生选择框和授权弹窗交互仍走平台验收。出站请求和探针 Workspace 写入各有自己的行为边界，批量动作需要在选择目标和种子时处理。

## 最小 L0 试点

| 命令 | 操作 |
| --- | --- |
| `pnpm -s probe seed s2 --name sample-s2` | 新建隐藏实例，通过正式开发 CLI 创建 3 个合成项目、嵌套目录、Markdown 和 Slides，停止后保留种子。 |
| `pnpm -s probe seed s4 --name sample-s4` | 创建 240 个项目，并在富项目里写 12 层目录与 24 份深层 Markdown。可用 `--projects` 调整项目数。 |
| `pnpm -s probe explore sidebar --name sidebar-run --from sample-s4` | 从停止的合成种子做 APFS 写时复制分叉。在分叉中检查项目和文件树菜单、悬停、展开与收起、改名和删除。 |
| `pnpm -s probe explore overview --name overview-run --from sample-s2` | 通过项目菜单打开概览，按文档类型筛选并保存。右键删除当前筛选，比对默认「全部文件」与工具条。 |
| `pnpm -s probe explore settings --name settings-run --from sample-s2` | 验证“对话模型”页添加供应商的往返与取消、空表单和非法 URL、回环发现模型、保存及重载。模型夹具只返回固定目录，测试不调用真实服务。 |
| `pnpm -s probe seed chat --name sample-chat --window hidden` | 创建合成项目、手册、长对话、引用、附件及成功和失败的工具历史。模型只使用本次进程持有的回环脚本。 |
| `pnpm -s probe explore chat --name chat-run --from sample-chat --window hidden --max-actions 1500 --max-seconds 1800` | 串行执行对话运行、历史和无模型引导。`--checks-only` 只执行第一份副本的运行专项。 |
| `pnpm -s probe seed editor --name sample-editor --window hidden` | 创建普通文档和虚拟渲染长文，使用开发 CLI 与真实编辑器交互写入合成内容。 |
| `pnpm -s probe explore editor --name editor-run --from sample-editor --window hidden --max-actions 1500 --max-seconds 1800` | 串行执行编辑器专项检查及可见入口遍历。仅复查连续动作时加 `--checks-only`，账本标明未运行遍历。 |
| `pnpm -s probe seed slides --name sample-slides --window hidden` | 用开发 CLI 写入演示稿源码：多页汇报、单字面字体、页序、三版历史、空白页和未完成草稿，再写一篇引用它的文档。不调用模型。 |
| `pnpm -s probe explore slides --name slides-run --from sample-slides --window hidden --max-actions 1500 --max-seconds 1800` | 串行执行演示稿专项检查及可见入口遍历。`--checks-only` 只运行第一份副本的专项。 |
| `pnpm -s probe seed canvas --name canvas-explore-seed --window hidden` | 用正式提交端口写卡片、分区、连线和受管图片。通过开发 CLI 生成待审阅改动，不启动模型。 |
| `pnpm -s probe explore canvas --from canvas-explore-seed --name canvas-explore-run --window hidden --max-actions 1500 --max-seconds 1800` | 第一份副本跑冷启动、拖动、撤销、焦点、保存和读图专项。第二份副本遍历画布界面及真实菜单。`--checks-only` 只跑专项。 |
| `pnpm -s probe seed base --name base-explore-seed --window hidden` | 经正式文档、插件 CLI、受管图片与审核 IPC 合成 24 列全类型表、任务表、跨表关系、多视图、待审阅改动、空白表与 2000 行大表，不直接改库。 |
| `pnpm -s probe explore base --from base-explore-seed --name base-explore-run --window hidden --max-actions 1500 --max-seconds 1800` | 第一份副本跑编辑结束方式、撤销重做落库、筛选选区、列与看板拖动、详情焦点、视图防闪现与大表虚拟滚动专项；第二份副本按列类型 × 状态遍历可见入口与菜单。`--checks-only` 只跑专项。 |
| `pnpm -s probe compare-exploration <基线账本> <候选账本>` | 对账相同试点和种子规模的两份完整报告，输出关键状态里的控件、字段及文案变化，同时列出源码 ID 和覆盖变更。 |

### 可见入口遍历

每轮先保留有业务断言的专项检查，再从试点根和浮层中发现可见入口。候选使用真实监听、原生控件、关联标签、菜单值和标记的组件祖先定位。每次操作后继续扫描，禁用项在后续状态可用时重新加入。菜单和悬停揭开的选项优先。列表以富项目、空项目、目录和文档区分同模板的代表状态，移动目标 UUID 归入同一能力。未标记的入口保留试点范围内的运行时身份。

每次派发前重新读取界面，核对操作类型、来源、控件种类和上下文。仍处在已观察到的可操作状态时复用该状态，离开后关闭浮层、返回或按记录的路径重新打开。重放逐步重新找元素，不保留之前的坐标。普通输入恢复旧值，新建项目名称等后续动作所需的合成值保留在副本中。账本的 `frontier.attempts` 留下发现状态、派发前后状态、分叉序号、动作索引或阻塞原因。状态摘要描述视图和可交互控件，不能证明全部后台数据相同。

离线模板按具体事件处理式标记删除、清空和重置等动作，声明式菜单按选项值标记。运行时再检查危险样式和名称。所有分叉从停止的合成种子串行启动。危险动作和紧接的确认放在分叉末尾，停止后清除工作副本，剩余队列换新分叉。遇到外部账号、真实服务、真实模型执行、系统文件或放宽权限的确认时保留未满足条件。设置试点只使用回环目录，概览在单独副本增加两段对话、标签、单选字段和保存筛选。侧栏的空白改名在编辑结束且原文档身份和名称保留时按取消处理。

`--max-actions` 默认 650（1 至 1500），`--max-seconds` 默认 420（1 至 1800）。两者由专项检查、复原、组合输入和全部分叉共享。每次派发前检查剩余额度，已经派发的动作、停止和证据写入可以晚于截止时间结束。详见 `limits` 和 `frontier.pending`。

### 画布定位与判定

画布的离线分母为插件 Renderer 的 Vue 动作节点和菜单命令。卡片、连线、自动排布、缩放和偏好设置的选项分开记账，复用同一个菜单命令的浮条和右键合计一次。标签和状态按操作记，颜色面板按选择监听记。动态文档与分区候选、文件树和标题栏等宿主入口另记在运行期。绘制在同一块 WebGL 表面上的手势共用原生监听，不能从元素个数推导入口数。命令、坐标、选区、相机、文档序号、焦点和实测动作结果见账本。

探针只读开发版 [CanvasView](../../../../packages/plugins/canvas/src/renderer/page/CanvasView.vue) 已装载的元素和相机。以舞台左上角为起点，加上相机偏移与缩放后的世界坐标。等高相对的两张卡可用相向边中点定位连线，换端点后继续用当前选中的端点控件。手势和焦点都交给真实输入。卡面色带在浏览器合成后的截图上计数，保存、重开、撤销、撤回和批量审批与副本 SQLite 中的正式元素核对。焦点专项在动作后不补点画布，直接用搜索或撤销检查按键是否送达。

种子含长卡、表格和公式、两类文档卡、图片、分区和密集画布。分叉启动前一并克隆图片存储，在合成副本中制造已删除引用和不认识的卡片，并用宿主语义层定义标签。文件树拖动在松手前记录预览或拒绝提示。批量删除的申请来自当前副本连接的插件 CLI，只针对合成卡片。展开的审阅详情会临时覆盖底层控件，几何检查把它视作独立浮层。收起详情后仍检查常驻审阅条和画布边缘的改动提示是否相互遮挡。画布的菜单遍历按内容依赖排序，创建和删除仅在副本中执行，单个命令的撤销也在同一视图验证。加入对话只生成引用，不发送。

### 合成前置

侧栏用指定合成项目恢复旧式资源节点，实际预览读取文本与图片字节。图片加载、解码失败、关闭与遮罩等交互均在分叉 Renderer 中验证。概览在副本里写入对话事件、改动文档记录与工作文件，用保存筛选打开看板并重新打开卡片菜单。设置从合成用户目录读取停用模型，并走回环目录注册、辅助模型选择和 OCR 配置。存储第一次读取按夹具拒绝，点击重试后请求实际本机 Host。夹具的运行结果记录在 `fixtureChecks`。

菜单选项通过现有 `aria-controls` 回到触发器。队列使用触发器身份和选项值区分两个选择器中的相同选项，账本继续用原源码 ID 和菜单值。表单行标签、控件 ID 和源码标记用于稳定定位，当前选项的文案不会产生新触发器。

### 文档编辑器

编辑器使用独立的 `editor` 种子。[前置构造](./orchestration/probeEditorSeed.mjs)走正式 Markdown 写入，包含标题、列表、引用块、分隔线、批注、代码、行内与独立公式、表格、图表及待处理修订。再由产品界面保存段落的两个版本、文档引用、手动文献和合成图片。长文按 1500 个根块触发虚拟渲染。探索模式只使用实例内剪贴板，复制事件写入的自定义字符串与文件分开传递，保留块引用和图片各自的粘贴行为。切换文档后才停止种子。

[专项检查](./orchestration/probeEditorPilot.mjs)对照格式栏收放时的字数位置、菜单可用高度与往返、查找框首次打开与重开、替换和撤销、版本对比、图片解码及过渡中的点击。[连续操作](./orchestration/probeEditorTransitions.mjs)覆盖块引用返回、选区格式、批注、审阅角色、修订和长文历史。[界面前置](./orchestration/probeEditorFrontier.mjs)只提供文档、聚焦、悬停、输入与拖选等进入方式。实际操作从当前区域和浮层的可见控件中选择，每步重新扫描。删除和修订的接受或拒绝会消耗数据，分别用一次性副本。离开副本后保留待探索的入口身份。角色表单只在本地编辑，跳过提交给模型、知识库外部来源和原生文件输入。

[离线清单](./orchestration/probeExplorerInventory.mjs)读取编辑器域的 Vue 模板，另按斜杠、块操作和表格行列三类菜单解析声明值。图表类型和表格样式从正式枚举展开。同一菜单同值去重，跨菜单保持独立。运行时发现的共享控件和参数实例另记。独立判定的排除及原因见[前置分类](./functions/explorerPreconditions.mjs)。不从分母扣除因文档内容、选区、禁用、遮挡或复原失败而漏掉的入口。

### 对话

[对话种子](./orchestration/probeChatSeed.mjs)复用 [Conversation 回归的回环服务](../../../e2e/shell-tool/harness/deterministicOpenAiChatServer.mjs)，用正式自定义端点接入和输入栏提交。合成脚本逐次返回工具、思考、文本或指定 HTTP 错误。关闭自动起标题，以免额外请求占用同一脚本序列。每份副本重新注册回环地址和合成密钥，只复制受管附件及开发数据标记，不复制账号或凭据目录。

[运行专项](./orchestration/probeChatPilot.mjs)检查长过程展开、写入后暂停与恢复。[实时场景](./orchestration/probeChatLive.mjs)覆盖问卷、命令审批、交互命令、计划和插话、错误恢复、改动清单及定时任务卡片。命令只在副本内重命名临时文件、等待合成站名或创建明年的一次性只读计划。只从计划卡片进入详情，不运行计划，审批只选拒绝或允许一次。运行专项不会确认完全访问或持续授权。

[历史场景](./orchestration/probeChatHistory.mjs)检查右栏和独立页、草稿、引用、来源、时间轴、改名及搜索。[附件](./orchestration/probeChatAttachments.mjs)从内存剪贴板或副本内 PNG 进入，页面文件选框由 CDP 接管。上传、预览、步骤与详情只拦截目标请求一次，让后续重试经过本机服务。历史子任务、卸载插件和网页图片由[事件存储回放](./runtime/seedChatReplay.mjs)恢复，没有启动子任务或外部检索。图片请求在整个分叉内由 CDP 交回合成图，历史菜单回访同一会话时仍有效。

[可见入口](./orchestration/probeChatFrontier.mjs)与编辑器共用[分区队列](./orchestration/probeFrontier.mjs)。可重放的区域只包含回答操作、工具选择、管理入口、新对话建议和历史菜单。发送、授权和文件导入分别走限定的连续场景。删除历史及确认放在当前副本末尾，空模型引导在另一份没有合成模型目录的副本验证。未操作的运行期参数项、插件控件和模板在账本中分开记录。

[离线清单](./orchestration/probeExplorerInventory.mjs)包括对话域内的 Vue 动作节点、装配对话的标题栏和项目导航入口以及声明式菜单。模型和会话 ID 按运行时实例记录。只转发生命周期或阻止冒泡的节点、未装配的开发页和插件组件、需要持续授权的选项分别给出扣除原因。缺少数据的业务分支保留在可操作分母。几何检查区分模型引导、图片上的操作条与引用移除键，继续比较同层按钮。左右移动附件时还比较图片次序，避免只看文字变化。

### 演示稿

[演示稿种子](./orchestration/probeSlidesSeed.mjs)经开发 CLI 的 `write_file` 写入 `deck.js` 源码，不经模型。七页汇报含文字、四种形状、合成 PNG、表格、柱状图、块公式与行内公式及溢出长文本。另有只装单字面字体的强调样式页、三页页序、写三次留下历史的文稿、只有一页空白的文稿和括号缺失的草稿。编译器不接受零页，空白文稿至少一页。引用文档由编辑器的 @ 候选写入，给被引用面板提供事实。图片字节归 AppData，每份副本和对话一样只额外复制受管附件与开发数据标记。

画布元素画在 Konva canvas 上，DOM 里没有。[专项检查](./orchestration/probeSlidesPilot.mjs)按当前页 RenderModel 的英寸盒子换算点击坐标，仍用真实指针输入。画面变化用像素摘要判断，等保存状态回到“已保存”且连续两次摘要相同后再比较。缩略图拖放用 CDP 截获浏览器拖动数据，在落点依次派发进入、经过和放下。专项包括：拖到末页之后的留白、单字面字体加粗后画面变化与撤销复原、新建空白页与撤销、缩放档位往返、属性浮条位置、经文件框插入合成图片和导出弹窗往返。导出确认只看到 Main 的保存对话框请求，取消后不写文件。整个分叉的页面文件框由 CDP 接管，只交回写进实例目录的合成 PNG。

[界面前置](./orchestration/probeSlidesFrontier.mjs)切页、选中各类元素、双击进入文字编辑、全选、右键缩略图及打开标题栏菜单。每次进入前回到单页视图、展开列表并适应窗口。缩放手柄只响应指针拖动，记为拖动入口；“让 AI 修改”只展开输入框，可以遍历，输入框的提交会启动模型，不提交。删除页放在分叉末尾。浮条上的颜色、填充、尺寸、排列和更多共用一个菜单按钮组件，按 `data-property` 分开入队；字号列表只试一个代表档，数字输入填 24，避免把文字撑出页面后挡住后续入口。命令条的“正在保存”有意延迟显示，动作后直接看提交队列，未清空时按忙碌继续等待。

[离线清单](./orchestration/probeExplorerInventory.mjs)读取演示稿渲染端的 Vue 模板，以及从文稿标题栏进入的版本历史和被引用面板。声明式菜单包括缩略图右键菜单、导出、对齐和层级、更多、文字对齐与缩放档位，按所属触发器分开记账。对话里的 Slides 工具卡片挂在对话时间线，交给对话试点；模板列表只引入了样式、未挂载；“交给 AI 修改”的逐层转发需要模型。这三类从分母扣除。只读预览挂在看板预览抽屉和对话输入的引用上，保留在分母并注明前置。几何检查对幻灯片列表的横向虚拟列表免检，舞台只在非适应窗口时允许横移。

两条通用修正也来自这一轮：定位目标时取窗口与各层滚动裁剪的交集，横向列表里被裁掉的缩略图先滚入再点；控件重叠只按裁剪后的可见部分计算，平铺视图末行被列表视口截断时不再误报压住下方工具条。数据未变时点“刷新列表”或“重新检查”不判无效控件。

### 多维表格

[多维表格种子](./orchestration/probeBaseSeed.mjs)完全经正式接口（`write_file`、`linnya base`、`base:rows` 受管图片与 `base:tasks` 审核 IPC）写入，不直接改 SQLite：包含一张涵盖全部 24 种现有列类型（含空值、长文本、多选、跨表关系、合成图片、本地文件路径、系统列）的普通表、一张含全部 9 种任务列及层级/前置/负责人/领取/交付/释放交接的任务表、两表之间的双向关联、表格/看板/画廊三种现有视图（含筛选、分组、排序、隐藏列与汇总行）、独立执行者写入产生的 Agent 待审阅样本、一张空白表以及一张 2,000 行大表。

[专项检查](./orchestration/probeBasePilot.mjs)按数据行与列 ID 定位目标（不依赖当前 DOM 行数），逐项核对：单元格编辑后的回车提交、Esc 放弃、点击切走提交以及评分星形双击不误入文本框；快捷键与工具条撤销/重做后界面文本、选区跟随与副本 SQLite（`semantic_object_values`）一致；筛选改变后编辑态与选区清理、清除筛选不闪现空态、筛选下新建记录自动带入筛选值；拖动列宽、换列顺序及看板跨泳道拖卡与撤销落库；打开/关闭记录详情后的网格焦点回归与方向键续用；网格/看板/画廊视图及跨表切换全程 rAF 采样无空白或占位符闪现；2,000 行大表的虚拟滚动与筛选汇总。

[可见入口遍历](./orchestration/probeBaseFrontier.mjs)覆盖工具条面板、批量选择、按「列类型 × 状态」归类的全类型单元格编辑器、列头菜单与列管理对话框、行菜单与底部汇总行、视图页签菜单与 CSV 菜单、看板与画廊配置控件、任务详情审核区、Agent 待审阅条、空白表引导与项目概览中的项目管理页签。[离线清单](./orchestration/probeExplorerInventory.mjs)扫描插件 Renderer 的 Vue 动作节点，并按列头、行、页签、新建视图、汇总、行高、看板卡片和文件链接菜单展开声明项，将币种、日期格式、泳道移动等动态枚举归并为能力族。独立开发页、文档页未挂载的内置批量条、需要真实模型的 AI 列运行和系统文件链接原生操作单列排除原因；版本冲突、零列空态等依赖业务前置的分支留在可操作分母。几何检查对网格视口、汇总轨道和看板泳道的刻意横向滚动豁免，仍检查工具条、详情面板、对话框与浮层的横向溢出及控件重叠。

### 账本口径

原始分母为试点内有源码文件的模板和声明式菜单 ID。分子按实际派发成功的动作去重，包含直接操作和操作期间真正执行的 Vue 监听。编译时只在探索模式包装监听，保留调用参数、返回值及函数形参数量。账本的 `direct`、`events` 和 `ids` 分别保留直接目标、收到的事件和归属结果。祖先关系只辅助定位，挂载、过渡等被动通知不计操作。空的组件加载状态表示未知。

`totals` 同时给出原始、排除、可操作、运行时已见和已操作数。无法在试点挂载、只有被动通知或受隔离条件限制的未操作项单列，`rows` 记录类别和理由。需要内容、选择、设置、右键或悬停，以及复原失败和预算耗尽的项仍在可操作分母。跨种子合并按源码 ID 去重，只要任一运行操作过就计入分子，只有在所有相关运行中均排除时才从分母扣除。

运行结束后保留覆盖账本、文案表扫描及对应的可见控件名字、整窗截图和审计索引，自动结束分叉实例。账本包含 Renderer 报错和 Main 重开、无可见效果的点击、几何、浮层关闭或超时、表单、往返和撤销结果。侧栏试点以 0、60、150 ms 为目标延时在项目展开期间切入项目，检查文件树高度、文件行和预留内边距。通用规则命中、文案候选和未达到的覆盖都留作复跑或人工复核，完整对照需要固定语言、视口和种子。

从窗口就绪后到停止前每秒采样一次 RSS，账本列出 Electron 及子进程、含 Vite 和看管器的完整探针实例两种总量。RSS 求和会重复计共享页，用于同机同配置比较。

几何检查通过实际指针命中识别上层浮层，区分正常遮挡与外部遮挡。可见标签下的透明原生单选与开关也参与状态比对。已经选中的单选项和已聚焦的行内编辑框可以保持不变，其无反应判定记为跳过。

覆盖状态为 `verified`、`exercised-smoke`、`blocked-by-precondition` 或 `unreached`。按钮禁用、需要外部前置条件或动作出现待确认异常时，有独立的阻塞原因和动作记录。备份后写入仅在分叉中执行，报告校验源种子数据库的摘要。

### 横向溢出

每次动作后在当前活动浮层或试点区域内找滚动容器，包括区域本身。以容器与视口相交部分的中心能否命中自身或后代确认可见性。用 CSS 像素比较 `scrollWidth` 与 `clientWidth`，忽略 1 px 以内的取整差。以下情况写入 `geometry.issues`，类型为 `horizontal-overflow`，记录视口、容器、两种宽度、超出量、横向 overflow 样式及被截表格的实测宽度。

- `auto` 或 `scroll` 产生可横移的范围，且原生横条未隐藏。系统可能在闲置时隐藏滑块，检查无需等它出现。
- 隐藏原生横条的滚动区还要有越过内容区边界的子元素或文本。使用 OverlayScrollbars 的表格即使配置了双轴滚动也要量实际列宽。
- `hidden` 或 `clip` 容器只在表格、行或单元格越过边界时报告。普通文本省略和输入控件内部滚动不计。

允许横移的情形只在可滚动时豁免。窗口宽度到达 Desktop 最小宽度 980 px 或以下时允许窄屏退让。[项目概览](../../../../apps/renderer/domains/workspace/features/project-overview/README.md)文件表从 1280 px 起检查，分栏对话表、横向看板和单行工具条允许横移。其余明确的横移场景包括横向吸附滚动、标签条、预格式文本和组件声明的 `data-linnya-scrollbar="hidden"` 滚动区。[数据网格](../../../../packages/renderer-ui/src/features/data-grid/styles/DataGrid.css)按内容伸缩列宽，固定首尾列，内部横向滚动区也属例外。新增例外要核对组件的交互约定，单凭双轴滚动样式无法判断设计意图。手动调宽或增列后的报警应回到全新克隆的默认列复核。

编辑器中，覆盖正文的独立工具条、底部字数与展开按钮、正文分别检查重叠，标题只量文字范围。可拖拽面板也检查窗口边界。同一文档里完全相同的几何异常只在首次作为报警，后续量值保留在 `issues` 中，`firstAction` 指向第一次动作，全部重复时记为 `repeated`。横向溢出可按 `issues[].type` 独立统计。创建批注时，正文已随焦点横移、焦点批注完全可见且额外宽度不超过该批注宽度时不报警。首次打开正文的不可见批注仍会被检查。

### 逐状态截图审计

按上表创建种子并运行 `explore`。打开输出 `artifacts` 中的 `*-audit-*.md`，按规则报警、专项检查、弹窗和菜单、页面和表单逐张查看。每条链接指向同目录下 `states/` 内的一张 PNG，按窗口 CSS 尺寸取图（默认 1400×900），保留整页上下文和可读文字。搬运时一起复制索引和 `states/`。动画定格及开发窗口录制继续使用时间拼图。

初始页、完成测量的动作后界面和专项检查按状态去重。状态由路由、文案、控件与字段、浮层、视口内可见选项、当前设置页签、几何和反馈决定。首次出现时立即写图，同一轮跨分叉重用。相同界面可以对应多个检查名；仅光标、动画帧或细微样式改变不保证产生新图。索引动作号从 1 起，账本 `screenshots[].actionIndex` 从 0 起，初始页为 null。`actions[].screenshot` 关联 `screenshots[].id`，`file` 相对于账本。检查名保存在 `checkpoints`，不把截图地址纳入跨版本状态比较。

对话、编辑器、演示稿、画布和多维表格额外输出 `states/manifest.json`。`file` 相对于该清单，`screen` 记录活动文档或对话位置、当前探索区域及浮层，`steps` 从新副本起按已观测的状态图取最短动作序列。先在各副本内分别求最短路径，再对同一状态取最短的一条，避免把不同撤销栈拼起来。这是界面复查路径，复现依赖隐藏数据的异常仍应使用完整账本重放。`theme`、`width`、`height` 分别记录主题和整窗尺寸。除通用状态外还区分选区、格式、滚动位置和浮窗尺寸。

只对停止的合成种子分叉，始终使用隐藏窗口。图和账本保存在本地，分享前仍需核对路径、凭据与账号信息。探索器不向外部服务发送图片或模型请求。手动执行 `node scripts/development/features/desktop-probe/acceptance/exploration-pilots.acceptance.mjs` 在 macOS 串行验证 S4 侧栏、S2 设置与项目概览，每个试点最多 1000 次动作、720 秒。该命令生成独立种子，检查业务效果、源库摘要、原图尺寸及索引完整性，打印证据路径。
