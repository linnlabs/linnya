# Canvas

Canvas 是自由画布文档插件。后端逐元素保存当前事实，Renderer 的 scene、缩略图与编辑器均是它的投影。Markdown 是 Agent 阅读与 CLI 正文写入的交换格式，不是可整份覆盖的画布文件。

框选加入Conversation后，引用chip只显示“画布 · N 张卡”，声明`hoverPreview: false`不弹悬停预览，避免遮挡输入框。点击先复核画布当前归属，再打开并定位仍存在的卡片。发送通过`prepareForSend`等待草稿保存并读取最新内容。

选中图片卡可打开[图片属性编辑](./src/renderer/features/imageEditing/README.md)，非破坏性裁剪、图注与替换保存为一次正式内容变更，并进入现有用户撤销链。

分区是带标题的染纸底区，用 `parentId` 把一类卡圈在一起，只有一层，自动长大包住成员；拖进拖出即改归属，拖标题条整区一起移动，删除分区不删成员。卡片可挂工作区标签与一个状态角标：卡片只存语义层标签 ID，名称经 Host 只读端口读取，状态画成右上角的小印签、标签画成卡下一行灰字，都在纸外、不影响测高；右键菜单挂取、Cmd+F 可搜“#名称”，CLI 可按标签筛选。画布不新建标签，见[卡片标签](./src/renderer/features/cardTags/README.md)。命名与“放进新分区”见[分区编辑](./src/renderer/features/sectionEditing/README.md)，提交规则见 canvasCommit，按区排布见 [canvasLayoutRun](./src/backend/features/canvasLayoutRun/README.md)。

单选文字卡可在“更多”或右键菜单“保存为文档…”：卡原地换成指向新 Markdown 文档的文档卡，编号、位置、分区、标签、状态和连线都不变，撤销只复原卡片、文档留着。正文有图片或文档引用、卡片锁定时置灰并说明原因，见[保存为文档](./src/renderer/features/documentConversion/README.md)。

## 边界与入口

- `shared/model` 拥有卡片、连线、正文及提交快照合同；类型来自唯一 schema。
- `backend/features/canvasCommit` 拥有当前内容的提交及唯一的有界请求回执，跨 feature 步骤由 backend orchestration 装配。
- `renderer/kernel` 只处理绘制与交互意图；Host 能力由适配器注入。
- 包外只消费 shared/backend/renderer 与测试专用 backend-test-support 入口，不 deep import。
- 文档引用、图片资产、历史保留、正文编辑器与 Conversation 权限仍由各 Host owner 通过窄门面提供。

当前内容提交及纯规则的职责见 [canvasCommit owner](./src/backend/features/canvasCommit/README.md)。

## 数据规则

卡片 ID 为画布内稳定的 `cN`，线为 `eN`；ID 永不复用。元素 revision、画布 sequence 与历史版本身份独立。相机和选择不进入文档内容。打开画布时回到本机记住的上次视口；本机没有记录时把全部卡片放进视口。视口按文档存在本机，最多记 200 份，不跨设备同步。每个写请求必须有稳定请求 ID，重试复用，不能靠相同内容猜测重试。

没有任务级文件锁。并发冲突按字段及实体依赖判断；当前编辑字段受保护。Agent 改动按对话与画布归组，用户撤销与组撤回分开；选择性撤回保留其他来源的后续修改。

## 用户撤销

`createCanvasHistoryRuntime` 由 Backend 按数据库实例创建，用户栈按文档与视图隔离，视图退出时释放；主窗口重载、崩溃或销毁也通过 Host 的 opaque Renderer 会话释放同一状态。旧会话不影响重载后的新视图，只有最后一个视图关闭才建立关闭恢复点和刷新文本快照；插件停用由版本 owner 统一刷盘。Agent 写入不进入用户栈。连续自动保存通过调用方传入同一个 `historyGroupId` 归为一步。`undo` 接受稳定请求编号与方向，返回提交回执及当前可撤销/可重做状态；重试不再次移动栈。

每个字段分开保存最后写版本与逻辑来源。撤销恢复旧逻辑来源，但修订号与字段版本继续增加，因此连续撤销能找到上一步，Agent 的过期写入仍会被拒绝。重做只反转实际撤销的子集。新增对象被其他来源修改或连接后整体保留，删除恢复必须匹配仍受历史记录持有的删除身份。删除身份不是正式元素或永久墓碑：用户栈退出、记录淘汰时回收。

提交参与者收到可信 `CanvasCommitContext`，在调用方同步 SQLite 事务内登记引用、资产等事实；发布只在事务成功后发生。同步日志最多 512 批；`readCanvasSynchronization` 遇到缺口或裁剪返回当前快照，日志不能承担撤回记录。

## 验证

插件自身提供 typecheck、test、lint、build 入口。guard同时按仓内Prettier配置检查正式src文件，禁止压行规避物理行计量；保留120行函数上限及文件600提醒、700职责审查、800失败规则，不因格式化放宽阈值。测试覆盖真实提交/重开、失败回滚、并发/撤回与插件生命周期；技术探针放在 `dev/probes`，本地结果不成为构建依赖。

Canvas 是随安装包分发的官方插件（`package.json#linnya.release.includeInOfficialRelease`），新用户与升级的老用户都默认安装。`pnpm exec tsx scripts/e2e/canvas-plugin/bundled-lifecycle.acceptance.mjs` 在隔离探针的随包模式里验证：默认安装并启用；从项目文件新建画布、写文字卡并持久化；商店卸载（通用确认，只卸载不删资料）后入口撤下、资料不动；重启后保持卸载、不被随包来源装回；从随包重装后原画布与卡片在界面里打开。正式候选包另由发布流水线验证安装包内的 Canvas 后端读回与受管 Shell 里的 CLI。

[Canvas Regression](../../../.github/workflows/canvas-regression.yml) 在 macOS、Windows、Linux 分别验证业务结果、离屏绘制的确定性工作量、同机DOM与位图内容以及独立Canvas制品闭包，并保留合成图像证据。身份牌与远景标签像素另由现有 `run-identity-atlas-probe.mjs` 独立验证，归档其PNG与JSON；依赖及平台准备成功后，即使前面的视觉门失败也继续运行，任一失败仍使作业失败。Linux使用Xvfb、sandbox与显式软件后端，软件出图只提供功能资格。Linux不代表新增Desktop发行平台。共享CI不比较帧耗时，也不能代替真实GPU、输入法和屏幕交互验收。固定模型任务与完整证据的评分入口见 [Agent验收](./scripts/agent-evaluation/README.md)；模型评测与无凭据CI分开运行。

Host侧集成测试会运行实际Canvas计算Worker，须先完成插件的backend构建；其他CI job的构建产物不能代替当前job的依赖准备。

## Renderer

单张文档卡近景聚焦时，通过Host公开挂载门面显示只读全文或类型owner详情；远景、框选和文字编辑期间仍保留位图。挂载取消、项目边界与相机分流见[文档详情](./src/renderer/features/documentDetail/README.md)。

`renderer/features/canvasDocument` 拥有每个表面的已提交文档会话。打开前先订阅变更，再读取快照并追平读取窗口中的版本；提交和 push 均从 `canvas:changes` 接纳连续增量或日志裁剪后的正式快照。旧表面的异步结果不会写入新会话。`cardEditing` 独立持有输入草稿、组合输入状态及保存屏障，失败时保留正文，自动保存不结束同一次文字编辑撤销组。

增量读取将通道解码、插件DTO校验与完整投影安排在分离task，让浏览器在大批正文的连续处理之间有机会处理输入和绘制。端口仍只返回已校验响应，投影仍一次完整安装。等待期间的新推送只提高目标序号，仍由同一个同步流程追平；同步结算交回通道前再次核对目标，接住安装后的同轮微任务推送。提交确认继续等待实际安装。关闭或切换表面使世代失效，已排队的短task结算后不再安装旧响应。

`renderer/orchestration/createCanvasSurface` 只装配文档端口、嵌入编辑器、选择及绘制；生产 Host 与 Electron 探针可以注入同一组窄合同。文件会话切换和手动保存通过保存参与端口等待草稿落盘。kernel 只产生交互意图和显示预览：3px 后才拖动，松手提交一次，Escape/失焦取消。框选默认触碰选中，Cmd/Ctrl 改为全包含；Shift 追加。

可见正文走 portable Markdown DOM 与同一排版 class，经共享光栅队列只生成可见区域的 4096px 分块。Bitmap 所有权转交 kernel，主题/正文版本改变会重建；材质仅修改边框背景，不重建正文纹理。正文为 14px、1.58 行高和 16/18/17px 内边距。表格单元格沿用这套字号与行高，末块不留段距、空段落保留一行高度；规则在共用正文样式里，编辑态、前台光栅与后台测高一致。相机、选择和用户材质偏好不写进画布内容。

出图按卡推进：文档卡的预览还在读取时不进入出图批次，先好的卡先出，不等同批里最慢的。重新打开或切回画布时先画每张卡上次的画面，正式内容照常重新出图后换上，内容没变就没有可见变化；引用的文档已删除、移出项目或插件停用时不画旧画面。记住的卡面存在本机（Renderer 的 IndexedDB，合计 64MiB 上限），不进工作区、不跨设备同步，规则见[卡面记忆](./src/renderer/features/rasterMemory/README.md)。

图片卡的受管显示源、归一化裁切和底部说明使用 `cardRendering/content` 的同一 DOM 投影及公开媒体样式，前台与后台出图一致。后台指定区域按输出长宽等比居中，边界不添加整图适配留白；导出倍率不受交互相机缩放范围限制。

后台HTML绘制使用HiddenWorker通用`renderViewport`能力。当前串行任务先按输出物理像素调整所属窗口，再设置DPR并等待布局帧；排队任务不能提前改变在途任务视口。测高仅分配正文宽度与有限高度，不为长卡创建整张窗口。视口和输出共同受16384单边、16M像素上限约束；真实正文像素门禁覆盖交错DPR和尺寸，不能用paint成功替代文字存在。

从文件树把文档拖进画布时，拖动途中就画出松手后文档卡的位置和大小（与真正落点同一算法），拖出画布即消失；拖文件夹时悬停就提示“文件夹不能放进画布”，也不接收放下；把当前画布拖到自己上松手时说明不能放进自己，与文档选择器不列出当前画布同一条规则。拖动途中浏览器只给数据类型、不给内容，所以分辨文件夹靠宿主文件树多放的 `application/x-tree-item-folder` 类型标记；条目 id 用 `application/x-tree-item-id`。这两个类型名属于 Host 公开合同（`WorkspaceTreeDragTypes`），画布从 `@plugin/renderer/workspaceRuntime` 读 `WORKSPACE_TREE_DRAG_TYPES`，不自己写字面量。提示由 `cardCreation` 的 `CanvasTreeDropOverlay` 画，样式在该 feature 的公开样式资源 `styles/canvasTreeDrop.css`。从外部拖入图片文件时，媒体输入在画布根容器的捕获阶段统一接管：落在正在编辑的文字卡正文内，按落点坐标走与粘贴同一条资产准备、暂存、只读和失败提示链插入正文；落在卡片外（包括空白画布、只读文档详情、锁定卡阅读器、正在编辑的分区标题与连线标签）维持新建图片卡，不污染单行输入框；非图片文件静默拦下默认行为，不带外部文件或文件树类型的编辑器内部拖拽保持放行。

文档卡也使用同一纯DOM投影：标题、无封面摘要、封面及不可用状态。Worker只消费请求中明确提供的授权`summary`和`previewStatus`；引用权限状态优先于迟到的预览状态，失去访问权时不显示旧摘要或图片，缺metadata仅显示不可访问身份牌。

## Agent 改动与确认

Backend 按数据库实例持有 `createCanvasHistoryRuntime`。组合入口位于 `backend/orchestration/history`；用户栈与 Agent 组共用 `backend/shared/history` 的字段片段及逆变更规则。`agentChanges`只拥有持久组与待确认批次，请求/审批回执共用canvasCommit的唯一owner。组按对话与文档累计，子 run 共享组；没有对话的开发 CLI 使用该画布的命令行组。外部 Agent 经 `linnya tools call plugin_cli` 写入时，Host 交来的执行者（入口与自报名称）也进组与请求回执的身份：同一对话里不同执行者各自成组，组上显示“名称 · CLI”，没报名称显示“Linnya CLI”；Linnya 自己的 Agent（含 Shell 里的 `linnya-canvas`）没有执行者，身份与以前相同，已有组不受影响。执行者不写进元素来源字段，也不参与批准、撤回或准入判断。对话身份没有外键，删除对话不丢撤回记录。`closeGroup` 关闭当前组，后续写入创建新组。

`commitAgent` 返回 `committed` 或 `pending`。待确认批次保存发起时的执行者，批准后按同一身份提交并落回原组。同一对话、请求编号的重试不受 run/工具视图变化影响；异载荷拒绝。删除用户创建的卡累计达到 20 张，或一批移动至少 20 张且覆盖当前用户卡九成时，整批保存为待确认。每组最多一批，新待确认替换旧批。只有可信 Renderer 入口调用 `resolveApproval`；CLI 不接收批准标志。批准按当前字段版本、编辑声明与预期删除修订重新验证；同意或拒绝后的重试有稳定结果。撤回或完成组使待确认过期。

组记录不依赖 512 批同步日志；进程重启后仍可撤回。`withdraw` 支持整组或元素子集，撤回本身进入发起视图的用户栈。新对象一旦被其他来源使用，整体保留；恢复删除对象使用原 ID，原位置被后来卡片占用时在四个方向中选择最近可用位置，并返回 `restored_nearby`。依赖消失或同方向线已存在时跳过，保留当前图。撤回后只有暂时跳过的改动留在组里：`user_editing`（用户正在编辑）和 `element_locked`（卡片已锁定）保留记录与角标，结束编辑或解锁后可再撤回；部分字段跳过时按各字段原因只留暂时跳过的字段（及因此受阻的同组依赖字段）；其余原因永久移出组。被删用户卡计数只清掉实际已恢复的卡。

`registerView` 幂等记录初开序号；`listGroups` 的 `deletedCards` 用于查看旧位置，`visibleDeletedCards` 仅包含当前打开后产生的删除框。这些可见删除框参与新卡避让，全部视图关闭后不留下隐藏障碍。`reviewElement` 只清除角标，不删除撤回记录；后续 Agent 再改该卡会重新标记。`retainedElements` 暴露用户栈和持久组仍持有的元素版本供资产 owner 计算保留集合。内容和组状态变化分别发布；调用方用 `groupsChanged` 接纳不增加内容序号的待确认、拒绝、完成和审阅状态变化。

## Host 文档与生命周期

画布完整后端包含正文校验、读写和排布等实现。日常启动只执行 `src/backend/declaration.ts`，枚举文件类型的
`isEnabled` 和禁用时也可能执行的数据库迁移使用真实函数。清单与 `src/backend/index.ts` 共享
`src/backend/definitions` 中的文档信息、版本对比模式、频道和隐藏窗口配置。推送频道与出图协议从
`src/shared/definitions/canvasPushChannels.ts` 和 `src/shared/rendering/definitions/canvasRenderProtocol.ts`
直接导入，避免启动时经汇总入口加载 Zod。

文档、CLI、IPC 或隐藏窗口编解码首次被调用时，宿主才加载完整入口。此前 IPC 只登记转发函数，启用只记录意图。
首次调用前，宿主用原服务补登记频道，再以插件身份同步启用。尚未加载时，停用会撤销启用意图，退出和工作查询不加载实现。
画布没有私有工具上下文绑定，宿主也会跳过未加载插件的绑定迁移。四类规则见[后端清单](../../../docs/plugins/guides/03-backend-contribution.md#按首次调用加载)。
随包安装和升级会在迁移前加载完整入口，以免迁移提交后才发现新版无法运行。旧宿主仍直接加载原入口。

Backend contribution 按数据库实例拥有文档运行态，停用释放定时器、编辑声明与用户撤销栈。创建在同步事务内维护 Workspace 节点、Canvas 当前内容和初始搜索快照；只读 VFS 投影不能被普通文本写入覆盖。正式写入将文档引用、受管图片归属和节点时间加入同一事务，Agent 的项目归属在最终提交时复核。成功后才发布内容序号；通知失败不伪称回滚。

搜索纯文本快照独立于历史版本：第一批脏内容启动 30 秒刷新，持续输入不会无限延后，关闭时刷新。引用投影使用 Workspace 当前路径；跨项目和已删除引用仅展示不可访问状态。快照按 UTF-8 限制为 1 MiB。Renderer `canvas:read` 可带视图身份登记删除框基线，`canvas:close` 释放视图。

历史面板经通用 documentHistory capability 读取摘要和恢复，Canvas 的 `history-preview` / `history-budget` 只传验证后的画布 DTO。恢复会话身份同时携带真实视图及该次草稿捕获编号，Backend 验证仍打开的视图，恢复推送回显完整身份；迟到的恢复结果不能清除后来的草稿。恢复前的脏内容与恢复结果均在同一内容事务形成检查点，恢复进入发起视图的用户撤销栈，保留既有 Agent 组。历史资产与当前内容、用户栈、Agent 组、待确认批次的可达集合一起登记/释放。详见 [版本历史 owner](./src/backend/features/canvasVersionHistory/README.md)。

画布的 `documentHook.versionDiff`（`canvasVersionDiff`）通过 `@plugin/backend/documentVersionDiff` 向统一 `linnya history` / `linnya diff` 与 `core_cli` 提供只读版本对比（与细粒度增量日志 `linnya-canvas changes` 并存、各有用途）。选版与反放全部在单次只读 SQLite 事务内复用 `versions.list` / `versions.preview`（`order = sequence + 1`，覆盖已落盘检查点与当前 head）：`normalized` 模式按元素稳定投影正文、图片资产与裁剪、文档卡目标路径、分区标题、连线端点与样式、锁/颜色/标签/状态，忽略坐标尺寸、堆叠序与时间戳，并通过有界 `domainSummary`（`canvas.element_changes.v1`）统计 `added` / `removed` / `contentChanged` / `layoutOnlyMoved`；`raw` 模式补出几何、堆叠与修订时间，并在两种模式和摘要中均对 `createdBy` / `updatedBy` 应用与 `changes` 同等的跨会话脱敏（只给 `user` 或 `{ kind: 'agent', currentConversation }`，绝不暴露原始 `conversationId` 或 `runId`）。
CLI 的 `payloadIdentity` 由可信编排从原始 operations/options 构造，不能由模型填写 hash。`replayAgentRequest` 在 Markdown 解析、append 归一化、测高及资产接管前查询；原始身份与成功回执在同一事务保存，正文变更不会让同次 append 重试变成第二次追加。未传身份时仍以正式 operations 为准。`approvalResults` 提供当前对话最近 50 条审批状态，CLI 读操作可主动报告已允许、拒绝或过期结果。

文字卡自动高度复用 shared 的 `canvasAutomaticTextHeight`。只拖左右边时保留自动高度，松手后以新宽度排版卡面正文，等受管插图解码和字体就绪再一并提交宽高，资源缺失时不提交。拖动上下边或四角时持久化为 fixed。编辑器 DOM 测量和正文在同一次更新提交。正文、拖动、缩放分别持有字段保护 owner，同视图只向 Backend 发送这些 owner 的字段并集；结束其中一个动作不会清除另一个尚在进行的动作，长拖动和缩放持续续约。

图片卡与正文插图只持久化受管 assetId/稳定 src。Renderer 从正式图片端口读取临时 bytes，用有界缓存投影为 data URI，避免 media 协议在 HTML 光栅时空白；异步准备图片不提前建立归属。文档卡经通用候选与 preview 门面读取当前项目标题、封面和不可用状态，打开仍走 Workspace 导航。Markdown 文档卡正文里的图片不随预览结果到达：卡片位图和选中详情按“显示尺寸 × 出图倍率”经 `acquireDocumentPreviewImage` 取档，与 Host 悬停预览共用同一份；隐藏导出 worker 不能访问 Host，由后端在装配出图资源时把清单里的图片按最大一档读成 data URI 放进 `documents[id].bodyImages`（键为图片来源），worker 只用请求里带的这些。搜索由 shared 纯函数同时供 Renderer/CLI 消费，不把内部文档 ID 当作可见正文。

显示图片共享 `cardRendering/content.resolveCanvasDisplayImages`：串行解码并生成长边不超过2048的派生，原始资源不进入长期显示缓存；查看原图仍按需读取正式资产。图片归属和结构化正文不使用显示派生。可见文档预览最多4个并行，preview缓存按32 MiB/128项限制；远景仅按owner的 `overview:thumbnail` 声明保留小缩略，不推断具体插件或有图即缩略。标题、preview及在途结果随文档变更和插件可用性失效。

Renderer只读降级同时关闭编辑器、插图锚点、拖动/缩放、菜单和快捷键写入口，释放字段声明但保留已有正文草稿。软件GPU或WebGL恢复提示独立于正文错误。历史预览为独立只读表面；恢复发起窗口的viewId通过通用 `historyClientSessionId` 冻结传递，不能选择其他窗口的撤销栈。

加入对话使用一个 Canvas 选区引用；发送前先等待仍打开表面的草稿保存，再经 Backend 冻结一次最新提交内容。画布关闭后仍可刷新，失败不会回退加入时旧文字。引用记录文档和卡片身份，点击经通用 Workspace 导航打开并定位；同一选区通过通用 composer 去重键合并。复制含标签的子图时保留目标 documentId，但为每个新出现位置分配新的 referenceId，避免原子引用索引冲突。

部分所选卡删除时只发送仍存在的卡；全部删除时引用保留原始选择身份、显示已删除并发送该次提交的删除说明，不含旧正文。撤销删除后，同一引用可再次读取恢复的卡。复制/剪切没有有效元素时仍失败，不能用删除说明替换用户剪贴板。

## CLI 与自动布局

`linnya-canvas` 通过正式 Plugin CLI bridge 注入已冻结的项目、对话及 run 身份，路径解析和最终提交均复核项目归属。外部 Agent 经 `linnya tools call plugin_cli` 调用同一套子命令，不调用 Linnya 的模型；它的操作批次经 `input_files` 先写到 `conversation:/inputs/<名称>`，再用 `--ops-file` 引用。`groups` 输出每组的 `executor`（外部执行者，Linnya Agent 为 null）。`read/show/find/neighbors/region/check/groups/receipt` 不创建写运行态；`apply` 先解析受管正文、批量真实测高，再作一次字段事务。`render` 只在授权 conversation 目录创建独占图像产物，返回正式 locator。访问按命令实际做的事申报：`apply` / `arrange` 改画布表，申报写内部数据（`internalDataAccess: write`）；`apply` 读会话里的操作批次和正文图片，申报读会话文件，`render` 写截图，申报写会话文件，其余命令只读内部数据、不碰会话文件。输入文件经 Host 的 `stageConversationFile` 暂存后读取（相对路径按 `conversation:/` 解析），越界路径、链接和超过上传上限的文件由 Host 在复制前拒绝，画布不接管副本、用完由 Host 删除。`apply` / `arrange` 确有改动的提交在同一事务里用 Host 给的 `recordDocumentChange` 登记进[行动账本](../../../src/domains/action-ledger/README.md)：文档、`update`、提交前后的画布序号与改动元素数，执行者由 Host 按入口绑定（外部命令行记为“名称 · CLI”，Shell 里是 Linnya Agent 的运行）。账本写不进去时整批回滚；重试命中旧回执、试运行与等待批准的批次不登记。界面上的提交、导入图片、整理、撤销重做与撤回 Agent 改动组，用 Host 在界面请求里给的同一种登记口入账，执行者是用户；用户批准待确认批次时另带批次里存的发起运行作为作者，按那次运行和对话都能查到。撤回与审阅仍按画布自己的改动组。Skill 维护模型可见语义操作合同，不开放磁盘数据库、批准标志或 Agent 坐标。

布局与检查在独立 Node worker 内执行，ELK 仅进入计算 worker 制品。取消、关闭视图和停用插件会终止未提交计算；最终提交保留已完成事实。新卡预测ID在进入事务前反绑本批临时名字，因此其他来源先分配同号卡也不会改错对象。期间尺寸改变、锁定、编辑声明及新增障碍按最新内容复核；布局只平移实际成功的目标组，不移动用户新增卡。

按区排布时，arrange 的 `sectionsPerLine` 指定每行（direction=down 时每列）最多几个分区，`followSectionLinks` 让区内按网格排的卡跟随跨区连线定先后。两者都是可选项，CLI 的 `--sections-per-line`、`--follow-section-links` 与 apply 末尾的 arrange 共用同一份选项合同；省略时排布结果不变。规则见 [canvasLayoutRun](./src/backend/features/canvasLayoutRun/README.md)。

CLI每批最多500个原始动作；末尾arrange计一个动作，展开的坐标更新仍与新增、连接共用一次原子提交，不受另一份500条展开更新限制。批量新增并整理时，elementIds明确限定本批ref，避免先提交默认空位搜索产生的长横排；“显示全部”保持最小2%缩放，不能保证这种长横排全部进入视口。

布局 `diagnostics` 描述本次计算窗口；命中正式请求回执时返回空诊断数组，提交序号、分配ID和逐操作结果仍复用原回执，不重新测量或运行布局。

Standalone `entry.command` 只提供 read/show/find/neighbors/region/check/receipt，显式指定 `--project`，可传 `--database`，用只读连接消费相同查询规则；receipt还需显式 `--conversation`。help 不加载原生数据库；该制品不装配写入协调器、Agent审批或历史运行态，groups只在App facade提供。Agent facade 拒绝上述独立宿主参数；修改和render使用App，render继续复用已注册的正式 Hidden Worker。

## 格式与损坏隔离

当前内容格式为1。读取时仅把可验证的元素交给显示投影；未知类型、非法正文/字段版本/排序、坏分组（父缺失、成环、父不是分区或分区嵌套，与写入校验共用 `canvasSectionParentValid`）及依赖隔离卡片的线保留原始SQLite行，并返回 `integrity` 诊断。出现任何此类问题或更高格式版本时整张画布只读，当前提交、撤销、批准与恢复共享提交入口并拒绝写入，避免老版本剥离未来字段。隔离只影响展示，不写占位节点、不回存过滤后的快照。未来增加真正内容格式迁移时，必须先用版本历史保留迁移前状态。

插件尚未发布，数据库初始化只保留一个v1；旧开发态v1～v5及旧哈希内容通过明确重建测试数据处理，不保留双读或回填分支。模型、会话与其他文档数据不属于Canvas重建范围。正式发布后的格式变化仍需正常版本迁移与样本验证。

兼容策略参考 [Excalidraw对未知属性保留的修复](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/CHANGELOG.md) 与 [tldraw的schema迁移owner约定](https://github.com/tldraw/tldraw/blob/main/packages/tlschema/README.md)；本插件以只读和原始行保留避免静默损失。

## Renderer 写确认

同一表面把commit、undo、排布和Agent组撤回/批准放入写确认通道。运输结果不确定时，保留原调用与冻结负载并显示“重试确认”；只重发同一requestId，其他意图等待。已收到成功回执但补拉失败时只重试接纳，不再次发送写入。明确业务拒绝会释放通道并保留对应草稿；关闭使本地等待失效，不否认后台已成功事实。初次文字卡已经创建而关联线跳过时接纳真实卡片身份，准确说明部分成功。

一次多图片导入先完成全部资产准备，再共同提交全部卡片、归属和一次用户撤销；准备任一图片失败时不创建部分卡片。准备结果只保留稳定资产身份与尺寸，不在UI数组长期持有原图字节。初始图框尺寸由shared `canvasDefaultImageSize`计算。

图片等比框统一消费Host的`displayWidth/displayHeight`（已考虑EXIF方向）；`width/height`仍是资产编码身份，不因显示转正迁移旧ledger。Renderer导入、Backend导入和CLI预检/正式写入共用同一显示比例；既有卡片及替换时的用户卡框保持既定布局，裁剪仍按浏览器转正后的图像范围归一化。

历史恢复的 `clientSessionId` 是Canvas的opaque `[viewId,captureUUID]` token。Header打开历史时冻结正文、临时新卡、连线标签的编辑世代；正式恢复通知先同步提交，再仅清理仍匹配的草稿。重复通知和旧面板的迟到通知不会删除后来的输入，恢复不调用保存旧草稿的finish。预算从Backend正式状态读取并订阅变化，超过软预算会说明最近5版与仍可达资产的保留原因。

Canvas表面、正文编辑器和历史预览统一读取Renderer UI公开的 `RENDERER_UI_THEME_ATTRIBUTE`，并监听同一属性。`moon-blue`依据Renderer UI正式语义仍使用浅色纸张；不能通过历史data-theme或dark class猜测当前主题。

表面通过CSS尺寸观察和分辨率media query分别接纳窗口大小及跨屏DPR变化；后者会重新调整kernel backing并失效正文采样，不等待CSS宽高变化。订阅按当前DPR重新建立并随表面关闭释放，参考[MDN的devicePixelRatio观察方式](https://developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio#monitoring_screen_resolution_or_zoom_level_changes)。

键盘与读屏通过同一选择/导航流程工作：搜索定位既支持卡片也支持线标签，关闭搜索/右键菜单和结束标签编辑会回焦画布；选中摘要复用正文搜索投影和当前可访问文档标题，限制朗读长度，不输出目标内部ID。失败草稿可显式选择“使用已保存内容”，经危险操作确认后仅放弃本地草稿；写入进行中或结果待确认时禁止放弃，不自动重载覆盖。

默认模式Tab/Shift+Tab按卡片顺序阅读，首尾可退出到浏览器正常焦点顺序；Command/Control加方向键选择最近的对应方向卡片，读屏同时播报卡片世界位置。树模式Tab创建子节点保持不变。导航只平移显露目标，不改变缩放倍率，详见[键盘与可读选择](./src/renderer/features/accessibility/README.md)。所有快捷键只在一张表里定义，速查面板（`?`、缩放栏问号按钮或缩放菜单）、菜单与悬停提示都从这张表按平台格式化，见同一文档。底栏的小地图默认收起，开关记在画布偏好里，见[小地图](./src/renderer/features/minimap/README.md)。

Agent几何动效只消费正式增量中每张卡最后一次来源；用户提交、初次读取和日志缺口的全量快照不猜测动画。会话原子保存当前快照与有界的卡片来源事实，不为显示动效长期保留delta的旧正文。超过200张受影响Agent卡采用整批动效，连线不计入卡数。定位使用共享纯相机拟合与320ms飞行，用户按下指针立即停在当前相机。

动画中开始拖动在真正越过3屏幕像素后冻结视觉起点，显示预览和最终绝对位置使用同一基准；松手按最新正式修订提交，不把delta再次叠到动画终点。Alt复制同样沿用视觉起点、保留最新内容。正文编辑、只读详情、缩放框及定位先完成目标卡的几何过渡，活DOM不会漂离纸面；单卡控制条跟随显示位置，多选不引入逐帧的大型DOM投影。

## 制品闭包

开发探针的普通定时等待复用 `@linnya/foundation`。Backend/CLI/计算 worker 构建把 Markdown Core 间接使用的 Foundation 一并内联，独立制品不依赖 Host 安装这个源码包。

独立只读CLI还支持按显式项目、对话和request-id读取持久回执。它与App facade复用`agentChanges/queries.ts`；正式制品门禁仅允许该只读闭包，仍禁止审批、写入与历史运行态进入CLI。查看回执不重新执行原命令，也不推测已丢失的模型输出。

`pnpm run smoke:plugin:canvas:artifact`先构建schemas和Canvas独立制品，再用临时隔离根验证checksum/content BOM、正式disk Backend加载、Skill/worker/migration发现、无数据库的CLI help、编译CLI真实只读SQLite与写入拒绝、编译Node计算worker及正式Host HiddenWorker的PNG/JPEG/取消/字体/标签/图片路径。临时制品根与数据库测试后删除。干净全量[本地 CI](../../../scripts/development/features/local-ci/README.md)复用本轮官方插件验收的打包结果；两套验收各自启动隔离环境。

各入口独立记录 esbuild 元数据和 bundle trace。`dist/backend/declaration.cjs` 预算为 64 KiB，打包和隔离冒烟都逐项核对清单与完整后端。隔离探针 `dev/probes/backendArtifactSmoke.ts` 验证登记和启用后完整入口仍未执行，记录首次 CLI 调用耗时并复核再次调用的结果。

main/CLI/compute 预算分别为 3/3.2/5 MiB。CLI 对内联的 Markdown、schemas 合同和 SDK 只做语法约简，保留错误栈中的函数名及制品边界检查需要的标识符。ELK只进入计算worker；main/CLI拒绝Pixi、Renderer和Host业务装配。CLI仅内联公开只读SDK入口，虚拟Host specifier不得留到独立进程；native模块保留懒加载并通过正式CJS Host白名单解析。公开barrel产生的空初始化闭包可保留，但输出AST必须证明未保留可执行写函数体。Renderer、HTML worker、CSS与字体引用均验证实际zip闭包，不把开发探针、元数据或源码混进制品。独立读取使用产品提供的Electron Node ABI，help也可由普通Node运行。

交互显示与提交保持分离：吸附只在不超过3000个其他可见候选时开启，8屏幕像素阈值同时给出非持久参考线，Alt/取消/结束清除。除边缘与中线对齐外还吸等距：拖到同一排（交叉轴有重叠）邻卡旁边时，间距吸到与邻卡和再外一张相同，或夹在两张之间时左右相等，参考线画成两段带端点短线的间距标注；同一轴上对齐和等距都在阈值内时取修正量小的一方。拖动卡片时，卡中心会落进的分区（与提交时归区同一条中心落点规则，已在这个分区里的不算）画选中色描边，松手即归入；拖着分区连同成员走不提示。每次移动要做的落点判断（会换区的卡 × 分区）超过 30 万次时整次不提示，松手照常归区，避免上万张卡整板拖动时拖慢画面。连线卡身落点保存auto，16屏幕像素圆点保存固定边；开始抓手只影响临时新卡朝向，起点仍自动。上下文创建在打开选择器前冻结世界位置；文档选择和图片准备不会改成新的视口中心。对齐和等距分布跳过锁定卡，线菜单支持反转和端点导航。菜单项图标集中在 `canvasChrome` 的 `canvasMenuIcons`，浮条菜单与右键菜单的同一选项共用同一图标；连线、排布等画布专用图标放在 `renderer/icon/`，是 Linnya 图标库按同一规范生成的组件（同步时整份替换，不在这里手改），对齐、分布、层级沿用平台图标，与 Slides 一致。颜色在浮条、连线工具条和右键菜单里都用 renderer-ui 的共用颜色面板（`CanvasColorPalette` 包一层），卡片显示纸色、连线显示线色，当前颜色带选中环；不另画一套圆点。工具条上的下拉（顶部自动排布、缩放倍率、小地图跳到分区、选中浮条的颜色、“对齐与分布”与“更多”、连线样式与颜色）都用 renderer-ui 的 `ToolbarMenuButton`，箭头动效、弹出位置与关闭方式与平台其他下拉一致；右键菜单仍由 `CanvasPortalMenu` 按点击位置弹出。多选时对齐与等距分布收在浮条的“对齐与分布”下拉里（不足三张时分布置灰并说明原因），“更多”菜单不再重复这两组；右键菜单保留对齐、分布子菜单。指针悬停可移动的卡片时光标是张开的手，拖动时握拳，按住 Alt 拖动复制时显示复制光标，悬停连线时是手指。

进入文字编辑时，低于30%先定位长卡顶部并放大到100%，随后等待正文当前倍率的精确位图接纳，再开启唯一DOM编辑器；切换选择或关闭会取消迟到的进入请求。精确位图能力失败时明确说明并继续正文编辑。线工具条按中点四方向和三档间距避让卡片、线与标签。

正文编辑层通过embedded Markdown的通用onNavigate消费捏合与空格/中键平移，复用kernel同一相机纯函数；普通滚动仅滚正文。浏览器无法确定鼠标或触控板，连续离散滚轮仅触发一次本机提示，不自动改偏好，捏合永远缩放；明确接受后才启用普通滚轮缩放。[WheelEvent单位](https://developer.mozilla.org/en-US/docs/Web/API/WheelEvent/deltaMode)不能作为可靠设备身份。连线拖动在目标卡显示同一kernel描边及四个圆点，右键属性共用正式线patch入口。

同文档多表面分别保留历史/引用定位注册。Host动作没有view参数时选择最近注册且仍存活的表面，关闭后恢复前一个。正文摘要预算维持UTF-16长度上限，按完整grapheme截断；完整正文不变。

开发构建的 backend、计算 worker 和 render preload 由 `tsup.plugin.config.ts` 一起生成；单独执行 `build:backend` 也会恢复 preload。插件 renderer 与渲染 Worker 页面由各自独立 Vite 配置生成，并与 backend、CLI 一起声明在 `package.json` 的 `linnya.development.requiredOutputs` 中，供探针启动前校验齐全与新鲜度。
