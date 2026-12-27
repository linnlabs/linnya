# app/layout 架构说明

`app/layout` 是 linnya 渲染进程的应用壳层。它不拥有具体业务数据，也不实现 editor、conversation、workspace、knowledgebase 等领域规则；它负责把这些领域能力装配成用户看到的窗口结构，并统一处理跨领域导航、布局几何和文档 runtime 生命周期。

本目录的核心目标：

- 顶层场景只有一个权威来源；
- navigation scope 和 layout state 分离；
- 文档打开、保存、关闭有统一编排；
- 左中右三栏几何可预测、可测试；
- domain 通过 port 表达意图，不反向依赖 app/layout；
- conversation 需要读取当前 workspace 上下文时，只能通过 `shared/ports/workspaceContextPort.ts`，不能直接读取 workspace store 或 file-manager；
- 折叠/展开只影响布局可见性，不销毁文档 runtime。

导航上下文通过 [`app/navigation`](../navigation/README.md) 的公开入口读取与切换，内部状态属于 `app/store`。这里的 Workspace stage、pane 与导航端口是应用界面名称，不代表 Runtime 数据工作区。

项目身份与 VFS 文件树由 App 常驻的 `useWorkspaceVfsRuntimeContextSync` 同步。切项目先撤下旧节点并作废在途请求，再读取目标项目，覆盖对话、文档及项目概览等入口。

已启用的文档类型可通过可选的 `prepareSurface` 提前准备编辑器。宿主只查看已经展开并加载的项目树。首轮插件入口同步结束后才开始准备，避免内置 Markdown 在登记期间抢先加载编辑器。如果用户已在文件树点选文档，首批入队时直接准备最后点选的类型，其他类型逐个等浏览器空闲帧，不加后台超时。两者共用并发上限（默认 1）。[历史加载器](../../domains/conversation/history/loader.ts) 正在打开对话时，撤回尚未执行的空闲回调，避免模块和样式加载挤占历史响应处理。加载结束后按当前项目队列重新等空闲帧。已启动的准备不会重做，已点选文件也不用等历史。后续插件同步按实际类型增删更新队列。每次准备耗时、取消/失败与打开命中率仅在开发或探针模式下写入统一性能收集口（`owner: 'surface-prep'`）。类型离开树或停用时取消。可选的 `setSurfaceRetention` 只通知插件能否保留闲置资源。当前项目已加载的可见节点和仍打开的文档标签决定留存资格。折叠目录不会撤销已打开标签的资格，删除最后一份文档并移除标签后不再留存。切换项目时先取消原队列并释放原项目的闲置资源，即使新项目也有相同类型，仍按新项目的树重新准备。窗口销毁及插件停用时也释放闲置资源。在用视图由原 owner 关闭。正常打开独立工作，准备过程不读取正文、不创建文件会话。

正式打开 Markdown 时，先保存并关闭旧会话，再让 Editor 按这次导航的取消信号读取目标正文，与挂载并行。挂载期间的更新也通知 Editor 作废这次读取。只有外壳就绪才允许安装正文。

启动时文件树先显示。显式打开文档或自动选中最近文件时，复用初次插件与文件处理器注册的就绪结果；等候期间以最新选择为准，离开当前项目文件列表会取消。已停用或未安装的类型仍由原有可用性提示处理。

文档引用持有Workspace的`nodeType`，与界面注册的`activeDocumentType`不是同一个名称空间。引用、反向链接和插件文档卡通过`openDocumentByNodeType`交给Host registry映射，再复用`openDocumentTarget`的保存、停用、挂载与可用性检查。`openDocument`和`openDocumentTarget`的`type`只接受界面类型，不尝试另一种身份回退。

知识库场景使用官方 `applicationSurface` 固定槽。Sidebar、项目首页与概览只投影当前可用贡献，
不加载知识库数据。导航保存后调用贡献准备口，停用/换导航撤销旧准备；全局弹层卸载并返回原项目工作区。
`GlobalModals` 只冻结引用身份后委派 `openSource`，不得列举知识库或把关联读取失败解释成默认库。
设置弹窗在 `GlobalModals` 里单独 Teleport、只在打开期间挂载，每次打开追加到 body 末尾；它常从插件弹窗里打开，同为 modal 层时前后只看 DOM 顺序，不能并回公共 Teleport。
开发启动器为当前主窗口提供录制能力时，`HeaderLeftSection` 在设置右侧展示录制按钮，按状态推送更新。按钮与快捷键共用主进程的开停逻辑。标题栏宽度计算在该按钮可用时才为它预留空间。[开发录制说明](../../../../scripts/development/features/dev-recording/README.md)

文件树与 Header 菜单冻结实际目标；Markdown 快照由 Host 文档 owner 读取，插件只接收目标内容。
`HeaderRightSection` 保持两栏几何、弹层及导航所有权，`HeaderPane` 共用标签栏、面包屑和按钮展示。
两栏各自的按钮分组与拖动边界保持在原 DOM 位置，弹层取当前按钮的定位元素。

## 当前目录

```text
app/layout/
├── AppLayout.vue
├── GlobalModals.vue
├── AppHeader/
│   ├── index.vue
│   ├── DevelopmentRecordingButton.vue
│   ├── DocumentTabStrip.vue
│   ├── HeaderCommentsButton.vue
│   ├── HeaderLeftSection.vue
│   ├── HeaderRightSection.vue
│   ├── HeaderPane.vue
│   └── HeaderHistoryButtons.vue
├── chat/
│   └── ConversationSidePane.vue
├── components/
│   └── PaneDivider.vue
├── composables/
│   ├── index.ts
│   ├── useActiveDocumentComments.ts
│   ├── useContentAreaStyle.ts
│   ├── useDocumentCommentsHeader.ts
│   ├── useDocumentHistoryPanel.ts
│   ├── useGlobalKeyboardShortcuts.ts
│   ├── useRightPaneResize.ts
│   ├── useSidebarAnimationEvents.ts
│   ├── useSidebarLayoutWidth.ts
│   ├── useSidebarResize.ts
│   ├── useSidebarSelectionVisibility.ts
│   ├── useStartupNavigationScope.ts
│   ├── useThemeManager.ts
│   ├── useWorkspacePaneGeometry.ts
│   ├── useWorkspaceStageMeasurement.ts
│   └── useWorkspaceVfsRuntimeContextSync.ts
├── definitions/
│   ├── layoutState.ts
│   ├── sidebarNavLayout.ts
│   └── workspacePaneGeometry.ts
├── document/
│   ├── CommentDisplayMenu.vue
│   ├── DocumentCommentsPanel.vue
│   ├── DocumentPane.vue
│   └── DocumentSurface.vue
├── functions/
│   ├── documentCommentsLayout.ts
│   ├── documentSelectionPresentation.ts
│   ├── headerPaneGeometry.ts
│   ├── layoutStateTransitions.ts
│   ├── sidebarNavLayout.ts
│   ├── workspacePaneGeometry.ts
│   ├── themeClassManagement.ts
│   └── workspaceVfsRuntimeContext.ts
├── orchestration/
│   ├── commentListFocusBridge.ts
│   ├── documentRuntime.ts
│   ├── markdownDocumentEditorRuntime.ts
│   ├── resolveCurrentOpenDocument.ts
│   ├── workspaceContext.ts
│   ├── workspaceDocumentExport.ts
│   ├── workspaceMutationEffects.ts
│   ├── workspaceNodeDeletion.ts
│   ├── workspaceNodeRemoval.ts
│   ├── workspaceNodeTransfer.ts
│   ├── workspaceReferenceContent.ts
│   └── workspaceNavigation.ts
├── sidebar/
│   └── Sidebar.vue
├── store/
│   ├── layoutStore.ts
│   └── sidebarNavLayoutStore.ts
└── styles/
    ├── editor-shell.css
    ├── index.css
    ├── layout-transitions.css
    └── layout-variables.css
```

## 场景与文档的滚动边界

`AppLayout.vue` 的 `.app-scene-shell` 持有场景修饰类。工作台只把高度传给直属包装层，知识库和插件商店由场景容器负责纵向滚动。`styles/editor-shell.css` 保留两层共用的基础样式。Markdown 的 `.editor-shell` 位于各自的 `MarkdownDocumentSurface` 内，正文滚动与文末留白留在这里。插件的 `shellClass` 作用于外层，不能把场景高度套到嵌套的正文包装层。

从 `.app-layout` 到工作台、文档窗格的容器都不铺底，直接露出窗口底色，规则与原因见[表面层级](../../../../packages/renderer-ui/docs/design.md#21-表面层级)。两处例外：标题栏要盖住滚到它下面的正文固定浮层，保留底色并单独成层；右侧对话窗格会被单独成层，文字需要同层的不透明底色。

## 分层职责

| 层级 | 职责 | 禁止 |
|---|---|---|
| `definitions/` | layout 领域的状态类型、pane 类型、scene 类型 | 写业务流程或副作用 |
| `functions/` | 纯函数：状态转换、几何计算、展示判断 | 读取 store、访问 DOM、调用 IPC |
| `store/` | 持有 layout state，并暴露同步 mutation | 读写业务 scope、执行异步流程、调用 orchestration |
| `orchestration/` | 跨 store / runtime / file-manager 的流程编排 | 写复杂计算规则、直接做 UI 展示 |
| `composables/` | Vue 生命周期接线、DOM 事件、app-level 状态同步 | 承载业务规则或代替 orchestration |
| `document/` | 文档 pane 与文档 surface 装配 | 决定打开哪个文档、直接保存文档 |
| `chat/` | 右侧对话 pane 壳层 | 复制 conversation domain 逻辑 |
| `sidebar/` | 左侧 sidebar 壳层 | 操作 workspace domain 内部 store 细节 |
| `AppHeader/` | Header 的三栏视觉投影与全局按钮；文档所在 pane 显示文档标签栏（`DocumentTabStrip`），状态见 `app/document-tabs` | 手写 workspace pane 几何魔数；绕过文档导航直接切换文档 |
| `styles/` | app layout 全局变量、壳层动画、编辑器 shell 样式 | 写 domain 组件私有样式 |

## 状态边界

### `layoutStore`

`layoutStore` 只保存布局和几何状态，例如：

- `scene`：`workspace`、`knowledge-base`、`plugin-store`、`project-overview`、`scheduled-tasks`、`workbench`、`custom-agents`
- `layoutMode`：`chat-centric` 或 `editor-centric`
- `sidebarMode`：对话/文件模式
- `activeDocument`：当前打开文档引用；整页上恒为 `null`
- `documentPane` / `conversationPane`：placement、visible
- `workspaceSplit.preferredRightPaneWidth`：当前物理分割的右侧宽度偏好；拖拽时直接更新，交换主/右 pane 时按实际宽度镜像更新
- `workspaceStageWidth`：不持久化的实时内容区测量值
- `documentPaneBottomDockHeight` / `conversationComposerHeight`：文档底栏与对话居中版式输入区的实测高度，供全局通知条避让；后者由 `ChatCentricPage` 接收对话域端口上报后写入，空态居中输入框不上报

它不保存：

- 当前项目 scope；
- 当前 conversationId；
- 草稿对话；
- domain 的业务状态；
- 旧顶层视图字段。

`layoutStore` 的 action 应保持同步、简单。涉及保存、关闭、打开、等待 surface ready 的流程必须放在 `orchestration/`。

### `navigationScope`

当前项目、Linnya 助手 scope、草稿对话、最近活跃会话属于 `apps/renderer/app/navigation/index.ts`。layout 层只在编排中读取或更新 scope，不能把 scope mirror 到 `layoutStore`。

### `uiStore`

`uiStore` 只用于 UI 偏好、模态框、临时显示状态。它不再参与顶层导航，也不再保存当前文档 id。

## 顶层场景

`App.vue` 根据 `layoutStore.state.scene` 分发顶层场景：

- `workspace`：显示 `WorkspaceStage`，内部承载对话和文档；
- `knowledge-base`：显示知识库页面；
- `plugin-store`：显示插件商店；
- `project-overview`：携带项目身份的全部文件表；
- `scheduled-tasks`：定时任务列表与详情；
- `workbench`：跨项目总览；
- `custom-agents`：自定义 Agent 列表与编辑页，场景可带 `agentId` 定位到该 Agent 的编辑页。

`workspace` 以外的场景都是整页，规则相同：

- 整页占满主区域，不是标签，也不放进右侧栏。标签只代表文件，整页上收起标签栏、交换位置和右侧栏开关，原位置显示返回按钮。
- 进入前由 `workspaceNavigation` 保存并停用当前文档，同时清空 `activeDocument`。不能直接让 `App.vue` 或组件切场景，也不能在整页上保留 `activeDocument`：没有会话的编辑器仍能输入，但内容无法保存。页面需要先加载时（知识库），准备完成后才停用文档，准备失败或被取消则留在原处继续编辑。
- 进入前的布局和导航范围记在 `store/workspaceReturnStore.ts`。整页之间切换保留最初的返回点。
- `returnToWorkspace` 恢复两栏摆放、侧栏所在层级和导航范围，侧栏列表保留用户在整页上最后选的对话或文件；文档经正式打开流程重新载入。停留期间原文档被删除、移走或插件停用时只恢复对话（`functions/workspaceReturnPlan.ts`）；原项目被删除时进入无项目的新对话。
- 在整页点开同一范围的文件或对话，按进入前的布局决定放在哪一栏，原来的另一栏随之恢复；跨范围时只显示点开的内容。
- 整页上切换侧栏列表、删除文件或插件状态变化不打开其他文件，也不离开当前页面。

- 从总览打开的对话、文档或项目，标题栏显示“返回总览”。这个返回点记在 `store/workbenchReturnStore.ts`，用户自己转去别处时清除。“返回总览”通过 `returning` 恢复原页、面板和滚动位置，侧栏入口按本机启动偏好进入。页内状态由 [workbench domain](../../domains/workbench/README.md) 保存。

设置是弹窗，不属于整页。

## 导航入口

`orchestration/workspaceNavigation.ts` 是唯一 app-level 导航入口。它负责：

- 进入项目 workspace 或 Linnya 助手 workspace；
- 打开草稿对话或历史对话，两者按同一规则决定放在哪一栏；带 `decisionCardId` 打开对话提交后只通过 `domains/conversation/features/decision-cards/navigation` 转交定位请求，不操作对话内部滚动容器；
- 打开 Markdown、Sheet、Slides；
- 交换对话和文档位置；
- 折叠/展开右 pane；
- 进入整页和返回工作区；
- 在离开当前画面前经 `shared/ports/navigationLeaveGuardPort.ts` 询问已登记的离开拦截器（如自定义 Agent 编辑页存在未保存修改时由视图登记、卸载或退出编辑态时解除；任一拦截器返回 `false` 即取消本次导航，不改变场景、scope 或侧栏）；
- 关闭文档；
- 取消旧文档打开 intent。

侧边栏项目入口通过 `orchestration/openProjectWorkspaceFromSidebar.ts` 组织“导航提交 → 项目领域投影 → 新草稿 → 文件树加载”。跨项目时禁止在调用 `workspaceNavigation.openWorkspace` 前直接改写 `navigationScope`，否则导航会误判为同一 scope，并把上一个项目的活动文档带入新项目。

侧栏删除由 `orchestration/projectDeletion.ts` 统一组织 Desktop 删除成功与外部删除通知后的收尾。
删除当前项目时先排入停用其已失效的文档会话，同时登记离开，再通过正式导航进入无项目草稿、清空项目树和历史展开意图。等待期间用户点了别处就停在那里，只把仍指向已删项目的范围、对话和返回位置换成无项目的草稿；
不能通过项目 store 直接切 scope。删除失败不提前清理界面，删除其他项目不改变当前导航。

domain 内部需要导航时，调用 `apps/renderer/shared/ports/workspaceNavigationPort.ts`。domain 不能 import `app/layout`，也不能直接调用 `layoutStore`。

`orchestration/workspaceContext.ts` 是 app-level workspace 上下文读取入口。它负责把 workspace store 与 file-manager 的内部状态投影为窄接口：

- 当前活动文档 session；
- 文档节点摘要；
- 当前项目摘要；
- 项目文件概要；
- AI 调用前的最佳努力保存。

conversation domain 只能通过 `workspaceContextPort` 获取这些信息，避免在对话编排、页面上下文和 API 网关里散落 workspace store/file-manager 依赖。

内置 renderer plugin ports 中的 `@plugin/renderer/aiInvocationPort` host 实现是可插拔业务域调用平台 conversation 的 app-level 入口。它负责把 conversation store、navigationScope 和 chatFlowOrchestrator 的内部协作投影成插件 SDK 的窄能力：

- 为指定 workflow materialize / 选择一个 AI 会话；
- 在指定会话里发送带 `fences` / `userQuote` 的消息；
- 把业务域错误展示到平台对话错误面板。

slides/canvas 这类可安装插件应在自己的包内生产业务引用和 AI 上下文，再通过 `@plugin/renderer/aiInvocationPort` 交给 conversation。插件不能直接 import Host 的 conversation store、navigationScope 或 chatFlowOrchestrator。Host 内部 domain 可以通过 `app/navigation` 公开合同读取导航状态和操作草稿；涉及文档与布局的导航仍走 `workspaceNavigationPort`。

`orchestration/workspaceReferenceContent.ts` 是 workspace `[#ref]` 引用解析所需内容的 app-level 读取入口。conversation domain 可以计算和展示引用，但不能直接通过 `workspaceGateway` 读取 Markdown 文档内容；需要候选根块 ID 时，只能通过 `workspaceReferenceContentPort` 获取。

`orchestration/workspaceDocumentExport.ts` 是“把对话源 Markdown 另存为工作区 Markdown 文档”的 app-level 编排入口。它负责：

- 根据 workspace 当前选择推导新文档父目录；
- 调用 workspace tree 带着正文与引用来源一次建好文档，并标记 New；
- 一并传回答所属的对话编号，后端据此收下图片并把不合格的块按原文留下，并把后端回报的“没能带入的图片张数”交还 conversation domain 显示；图片规则见 [Markdown 图片](../../../../src/domains/markdown/features/image-content/README.md#回答另存为文档的图片规则)；
- 建好之后通过 workspace navigation 打开。打开被后一次点击接管或失败，都不影响“已保存”。

正文不经过编辑器写入：先建空文档再写，用户中途点别的文档就会留下一份空文档。

conversation domain 只能通过 `workspaceDocumentExportPort` 表达导出意图，不能直接 import workspace store、file-manager 或 document runtime。

`orchestration/workspaceMutationEffects.ts` 是 workspace mutation bus 的前端消费入口。它只处理 app 级工作区事实事件，不读取 conversation run / tool output 结构：

- `workspace.node.*`：刷新文件树、标记新节点、处理 active document 删除；
- `workspace.document.updated(pending)`：当前 Markdown 文档匹配时同步 pending revisions；
- `workspace.document.updated(version)`：当前插件文档匹配时派发给插件 renderer document mutation handler。Markdown 更新把事件身份交给编辑器会话，只有已确认保存的同一事件可以省去全文重读。

`orchestration/workspaceNodeDeletion.ts` 统一编排用户删除与 mutation bus 外部删除：关闭被删 active runtime、刷新树、按删除前树顺序选择相邻 page，并在项目没有 page（只剩图片/附件也算没有）时让原文档 pane 显示“暂无文件”。文件空态只能替换文档内容，必须保留对话原本位于中间或右侧的布局与可见状态。删除按钮只通过 `workspaceNodeDeletionPort` 表达意图，不能直接拼接 selection、layout 和 navigation 状态。

`orchestration/workspaceNodeTransfer.ts` 是文件/文件夹跨项目转移的 app-level workflow。它先调用后端预检取得完整子树 ID；活动文档命中时先按文档 ID 经 `layoutStore` 临时锁定该文档区输入并等待界面更新，再通过 file-manager 保存、执行原子 transfer 并完成来源项目的停用、树刷新与 page 选择，结束或失败时解除锁定（不持久化，不影响其他文档）。外部 `workspace.node.transferred` 事件在来源项目执行移除，在目标项目刷新根目录。Workspace UI 只能通过 `workspaceNodeTransferPort` 请求转移，不能直接调用 transfer IPC。

`orchestration/workspaceNodeRemoval.ts` 提供删除与跨项目移动共同需要的“节点离开当前项目”流程：保存删除/移动前的树顺序、选择相邻 page、查询最近 page、刷新来源 parent 或根目录。具体删除/转移用例拥有自己的写入时序和本地 mutation 去重，不得复制这套规则。

`orchestration/resolveCurrentOpenDocument.ts` 以 `layoutStore.activeDocument` 为当前打开文档权威，并通过 document type registry 把 active document type 映射回 workspace node type。Slides 这类没有 file-manager session 的 surface 也必须走这个 resolver，禁止再用 conversation/tool-output 结构猜测当前文档。

Workspace Mutation Bus 的完整契约、发布规则和插件接入规范见 [Workspace Mutation Bus](../../../../docs/workspace-mutation-bus.md)。

## 文档 runtime

文档 runtime 由三部分协作：

1. `workspaceNavigation` 决定打开意图、保存旧 session、更新 layout；
2. `DocumentSurface` 根据 `activeDocument` 挂载具体 surface；
3. `documentRuntime` 通过 `documentSurfaceRuntimePort` 提供 ready 等待和清理。

`documentSurfaceRuntimePort` 只表达任意插件 Document Surface 的挂载就绪事实，不认识 Markdown、Tiptap 或具体 editor 实例。平台 Markdown file handler 和 HTML 导出编排需要访问 Tiptap 时，必须通过独立的 `markdownDocumentEditorRuntimePort`；其他插件拥有自己的 renderer runtime，不把类型特判加回通用 surface 流程。

规则：

- Markdown / Slides：先挂 surface，等 surface ready，再激活 file-manager 或加载 deck；
- Sheet：先由 file-manager handler 准备 pending open context，再挂 `SheetCanvas`；
- 每次打开文档都有 AbortController，旧 intent 不能继续写入新 surface；
- 普通打开和文档内跳转共用同一个打开流程。挂载期间由 `documentOpening` 禁用文档区输入，标签只同步已完成的打开。等待超时、读取失败或保留文档区的导航取消打开时，恢复上次成功的布局和项目，重新激活已经关闭的旧会话。连续点击时，最后一次打开继承同一个恢复点。离开文档区的导航直接接管布局；
- 连续点击以最后一次为准。换文档、换项目和进入整页都要先保存旧文档，等待期间登记为同一份导航凭据，后一次点击会接管它：旧文档还没开始关闭就保留会话继续编辑，后点的内容不等保存；已经开始关闭则先恢复旧文档。被接管的导航不再切换界面、加载对话或新建草稿。关闭文件不算去别处，不会被同项目的后续点击取消；
- 调用方不在导航前自行保存或停用文档。导航端口上切换界面的动作（`open*`、`returnToWorkspace`）返回是否真的到达：被后一次点击接管时为 `false`，失败时抛错。`await` 之后还要改选区、侧栏、对话、草稿，或向编辑器写内容的调用方，收到 `false` 必须停止；
- 与切换画面同时生效的改动（例如新草稿）经 `enterWorkspace` 的 `onEnter` 执行：排在进入之前，被接管时已经清掉原对话；排在载入文档之后，会先闪出旧对话；
- 被接管时，还在排队的保存轮到后直接跳过，正在进行的保存照常完成；最后一次有效离开总会保存；
- 折叠右 pane 只改变 `visible/occupied`，不关闭文档；
- 同一 navigation scope 内遵循“点哪哪出/换”：主区是对话时点击文档会打开/切换右侧文档 pane；主区是文档时点击对话会打开/切换右侧对话 pane；点击与主区同类内容只切主区，不影响右 pane；
- 跨 navigation scope 点击对话或文档时，必须关闭当前右 pane，避免一个工作台同时展示两个项目的上下文；
- 关闭文档、切换文档、离开 workspace 才允许保存、deactivate、销毁 runtime。

## 三栏几何

workspace 视觉上是三栏：

```text
左侧 sidebar | 主 pane | 右 pane
```

Header 也必须投影同样的三栏结构：

文档操作统一使用一个 More 菜单，合并平台 Markdown 操作、可用的历史入口和插件 documentActionMenu。
文档评论入口（`HeaderCommentsButton`）放在文档所在窗格的 More 菜单左侧，与 `DocumentPane` 共用 `useActiveDocumentComments` 订阅当前活动文档在 `domains/comments` 登记的 `DocumentCommentsController`：只有当前文档已登记评论接口时才显示，展示未解决条数（`0` 不显示数字、超过 `99` 显示 `99+`），鼠标按下不抢编辑器焦点，点击开关 `commentsViewStore.listOpen`。在两篇同样支持评论的文档间切换时，沿用上一份入口和列表直到新文档接口登记再平滑替换，不闪烁且不改变正文宽度；切到不支持评论的文档或关闭文档时立即收起，切回支持评论的文档再立即显示。
Header 只根据响应式文档类型贡献挂载 [历史面板](../../domains/document-history/README.md)，
不实现版本选择、恢复或插件预览逻辑；切换文档与插件停用会卸载面板。
`useDocumentHistoryPanel` 是菜单入口与对话改动清单请求的唯一打开入口：两者都在打开时冻结文档类型提供的
`historyClientSessionId`，切换文档关闭面板并清空该标识，版本恢复不会缺少或误用编辑会话。外部请求会先打开文档，
该类型的会话读取返回 `null` 表示表面尚未登记，此时按短间隔等它登记后再消费请求，请求过期或切换文档即停止等待。

- 左侧 Header：全局按钮；
- 中间 Header pane：跟随主 pane，显示主 pane 的标题和操作；
- 右侧 Header pane：跟随右 pane，显示右 pane 的标题和操作。

标题栏空白处负责拖动窗口，按钮和更新入口各自排除拖动。右侧透明层横跨整个标题栏，必须阻断拖动属性的继承，同时保留底层的拖动区。Electron 在页面收到鼠标事件之前判定窗口拖动，因此只看按钮是否被 DOM 遮挡会漏掉这类问题。验收见 [标题栏扫描](../../../../scripts/development/features/desktop-probe/README.md)。

Header 只拥有 pane 几何和标题 segments 的摆放，不拥有具体业务 surface 的导航状态。文档标题由
workspace 投影为 `项目 / 文档路径`；Conversation 标题由 Conversation 域投影：普通对话显示
`对话标题`，Subrun 详情显示 `父对话标题 / Subrun 标题`。Subrun 的临时 scope 归
`features/subrun-detail`，`HeaderRightSection` 只能通过其公开只读 selector 消费，不能把 scope
复制进 `layoutStore`，也不能从 DOM、消息文本或当前 Agent 类型猜标题。

同一份 Conversation 标题 segments 必须同时供主 pane 和右 pane 使用，左右交换只改变摆放位置，
不能创建第二份 Header 状态。Subrun 的父对话 segment 可以发出返回意图，但不直接操作详情
surface 或 DOM；返回行为仍归 `ConversationHost` 的精确消息锚点导航，Header 不绕过该 owner。

几何规则集中在：

- `composables/useSidebarLayoutWidth.ts`
- `composables/useWorkspacePaneGeometry.ts`
- `composables/useWorkspaceStageMeasurement.ts`
- `composables/useRightPaneResize.ts`
- `functions/headerPaneGeometry.ts`
- `functions/workspacePaneGeometry.ts`

对话 pane 的最小宽度为 `360px`，文档 pane 的最小宽度为 `480px`。两者都没有固定最大宽度；右 pane 在当前窗口里的动态上限，只用于给主 pane 留出对应的最小宽度。窗口无法同时容纳两个最小 pane 时，右 pane 保持挂载但暂不占位，窗口恢复后自动重新出现。

点开文档或对话时同样按这条判断落点（`functions/workspacePaneNavigationPlan.ts`）：按原规则该进右 pane、但右 pane 当前放不下时，点开的内容改进主 pane，原来在主 pane 的内容退到右 pane（暂不占位，窗口变宽后自动出现），效果与顶栏“交换位置”相同。不替用户收起左侧栏：左栏收放归用户，而且左栏收起后窗口仍可能放不下两栏。判断用的舞台宽度与 Header 共用 `resolveWorkspaceStageAvailableWidth`：舞台没挂载（从项目概览等整页点文件）时按窗口宽减左栏占位估算。

几何计算优先使用 `WorkspaceStage` 的 `ResizeObserver` 实测宽度。侧栏展开、收起和拖拽过程中，Header 与内容 pane 必须逐帧消费这一个测量结果，不能分别使用目标 sidebar 宽度推算；左侧栏过渡期间由 `.content-area` 的 `margin-left` 提供唯一过渡源，右栏外框与 Header 不叠加二次宽度过渡。

主 pane 的标题栏左缘跟着实测的侧栏宽度走，走到左侧按钮和更新入口右边就停住，收起和展开途中都不盖住入口。侧栏的目标宽度只作为这段让位的上限：展开后入口收在侧栏以内，不能把主 pane 推离侧栏。它不参与位置推算，规则在 `computeHeaderPaneGeometry`。

`DocumentPane` 拥有文档窗格底部这块区域。Markdown 居中命令条与右下底栏（收起后的格式胶囊、字数）同贴底边；任一底部常驻控件显示时，`DocumentPane` 实测两者中的最大高度，在 `.document-pane__body` 上给出 `--document-pane-bottom-reserve`（贴底距离 + 底栏实测高度 + 间隔）。其它悬浮在窗格底部的条（如编辑器的文档级修订工具条、“回到来源”）至少离底这么多，叠在底栏上方，不能各自写死离底距离而互相遮挡按钮；不在文档窗格里时这个变量不存在，按各自默认距离。

`DocumentPane` 同时承载右侧文档评论列表（`DocumentCommentsPanel` + `CommentDisplayMenu`）：
- 评论列表是一张悬浮卡片，离窗格上边 4px、右边和下边各 12px，并排和盖在正文上时外形相同；
- 宽窗格时，`.document-pane__comments`（宽 `356px`，含右侧间距）与 `.document-pane__body` 并排排布，正文、底栏和修订条一次性排在 `.document-pane__body` 目标宽度内；
- 当 `paneWidth - 356 < 480`（规则见 `functions/documentCommentsLayout.ts`）时，评论列表改为绝对定位浮层盖在正文右侧（使用 `floating-panel` 层级），同时在 `.document-pane__body` 上提供 `--document-pane-right-reserve`（评论列表实际占宽；关闭离场期间立即归零），窗格内的底部浮条（格式栏、文档级修订工具条、“回到来源”）据此在列表左侧余宽内居中，修订工具条在极窄时自动换行；格式栏收起时右下角的字数和格式按钮让到列表左侧，展开时左侧只够放格式栏，字数留在原处由列表盖住；同时给出 `--document-pane-right-covered: 1`，正文右侧留白里的评论图标据此收起，不从卡片右边的缝里露出来；窗格变宽后自动恢复并排；
- 只有用户开关列表时才播轻量滑入/淡出（`transform` / `opacity`），且关闭离场期间列表立即脱离文档流，让正文第一帧恢复满宽；切换支持评论的文档或切离不支持评论的文档时不播进出场动画；头部关闭钮左侧通过 `CommentList` 的 `#header-actions` 插槽放入“内容旁的显示方式”菜单（`CommentDisplayMenu`，读写 `commentsViewStore.display`）；
- 评论的作者名与“能交给哪些 Agent、用什么模型”在 `DocumentPane` 上提供，正文旁的卡片和右侧列表共用；后者由 [`useCommentAgentDirectory`](../workflows/comment-agents/useCommentAgentDirectory.ts) 组合：名单与新建对话能选的相同，模型与思考强度用输入框当前生效的；
- 顶栏按钮与列表的键盘焦点往返由 `orchestration/commentListFocusBridge.ts` 协调：键盘打开列表时焦点移入列表；点关闭钮，或没有展开的评论时按 Esc，都关闭列表并把焦点交回顶栏评论按钮。

分割线属于 `WorkspaceStage`，不能再放回 `DocumentPane`、`ConversationSidePane` 或具体空态。真实文档、文件空态和右侧对话必须复用同一个拖拽入口和同一份宽度偏好。

交换主 pane 与右 pane 时，内容和当前实际宽度必须一起交换。交换编排使用 `WorkspaceStage` 的实测宽度和统一几何函数镜像分割线，不能只改 `layoutMode` 而把宽度留在物理槽位上。

`ConversationSidePane` 是异步加载的纯布局壳，只拥有 `aside` 语义、尺寸和活动态透传。主区与右侧的 scope 分派、项目/Linnya 选择、草稿空态和历史 Host 装配统一归 `app/pages/WorkspaceConversationSurface`；SidePane 禁止直接读取 conversation store、判断内容相位或挂载 `ConversationHost`。

Header 和 `WorkspaceStage` 中的中右分割线通过 `interactionGroup="workspace-split"` 表达同一条物理边界。内容区分割线 hover、键盘 focus 或拖拽时，Header 对应线段必须同步高亮，不得各自维护交互状态。

不要在 Vue 组件里手写按钮宽度、窗口控制区宽度、pane 边界魔数。Header 和 WorkspaceStage 必须从同一套语义派生边界。

## Markdown 滚动与文末留白

WorkspaceStage 外层 shell 只负责传递可用高度，Markdown Document Surface 的内层 shell
独立滚动。工作台的满高规则必须用直属子选择器限定 `.scroll-content-wrapper`，不能命中
嵌套文档中的同名包装层；文档包装层由正文自然撑开，才能让 shell 的 `50vh` 底部留白
始终跟在最后一个块之后。若把它限制为 `height: 100%`，长文档会溢出包装层并覆盖留白。

文末留白属于 shell 布局，不写入文档空块，也不计入最后一个 RootBlock 的高度缓存。
验收需在工作台嵌套结构中检查长文档滚到底、短文档、窄 pane 和末尾光标定位。

Markdown Surface 在滚动 shell 外提供文档局部视口，并通过 Revision 的公开挂载点合同承接文档级
修订工具栏。工具栏以该视口居中、固定在底部，不跟随正文滚动，也不依赖侧边栏宽度推算分栏位置。

## Pane 显隐契约

`mounted`、`visible`、`occupied` 是三件不同的事：

| 状态 | 含义 |
|---|---|
| `mounted` | runtime 是否存在 |
| `visible` | 用户是否看得见 |
| `occupied` | 是否占布局宽度 |

折叠右 pane：runtime 保持挂载，`visible=false`、`occupied=false`。  
关闭文档：保存并 deactivate 后，清 `activeDocument`，runtime 才卸载。

右侧 pane 的展开 / 收起必须使用抽屉几何：外层 frame 只动画 `occupied width` 并裁剪内容，
内部 Document 或 Conversation surface 始终使用 `rightPaneWidth`。禁止让内部对话跟随 frame 从
`0 → target` 逐帧变宽，否则 Markdown 会连续换行，Conversation virtualizer 还会在稳定宽度
提交时再次恢复锚点，表现为正文先上移再归位。右侧 Conversation 在展开前恢复活动，在收起
动画结束后才停用虚拟列表与 observers；不能提前清空退出动画，也不能在完全隐藏后继续工作。

不要用一个 `v-if` 同时表达“用户看不见”和“runtime 应该销毁”。

## Sidebar 协作

`sidebar/Sidebar.vue` 是 app 壳层，负责给 workspace sidebar 注入：

- 当前 scene；
- sidebar mode；
- 切换 mode 的入口；
- 进入知识库等 app-level 导航动作。

内容区始终保留 300ms `margin-left / margin-right` 过渡，让 Sidebar 打开、关闭时正文宽度
平滑变化；不能因 Conversation 是否生成而切换成瞬时宽度。生成期的高成本 Markdown 提交
由 Conversation 根据真实内容列 resize 自己调度，AppLayout 不依赖 conversation store。
AppLayout 的 `.content-area` 规则必须限定到 `> .main-container > .content-area`，不能命中
AnswerMessage 等 domain 内部的同名局部 class。

侧栏按钮收放时只有 `.content-area` 的 `margin-left` 一段位移过渡。`Sidebar` 与 Header 里的侧栏延伸不自带位移动画，
它们的 `right` 用 CSS 锚点（`anchor-name: --app-layout-content`）贴在 `.content-area` 左缘上，在同一次排版里跟着正文走，
所以两条边同一帧起步、逐帧重合，快速反向也一样；侧栏不淡入淡出，点击后第一帧就跟着正文动。显隐由 AppLayout 上的 `app-layout--sidebar-collapsed`
驱动（`display` 用 `allow-discrete`，滑出播完才隐藏），不用 Vue `<transition>`。为什么不用 `<transition>`、`transform` 或 `left`
过渡，见 `styles/layout-transitions.css` 的注释。侧栏按钮按 renderer-ui design.md §8 的约定鼠标按下不取得焦点，
编辑器里的光标和选区收放后原样保留，键盘聚焦按钮时焦点照常留在按钮上。改动这一块后运行 `pnpm -s probe accept sidebar-toggle`，
它同时检查边缘对齐和这几条焦点规则。

`useSidebarAnimationEvents` 以真实 `transitionend` 结束正常动效事务；拖拽侧栏时 CSS 已进入
`panel-resizing` 并取消 transition，因此在手势结束且最终宽度提交到 DOM 后主动结束事务。过渡没走完又点一次时，浏览器用新的
margin 过渡接替旧的，并对旧的派发 `transitioncancel`；这时新过渡仍在跑，事务不结束，否则 Header 与右栏的二次过渡会被提前放开。批注位置的逐帧计算
只由 EditorContext 响应 `sidebar-anim-start/end`，AppLayout 不再建立第二套 300ms rAF 重算。

`layoutStore.sidebarTransitionActive` 只在按钮收放的 CSS 过渡期间为真，拖拽不算（拖拽是逐帧硬夹紧的实时布局）；由 `useSidebarAnimationEvents` 维护。
`DocumentPane` 把它与 `documentPaneFollowsSidebarTransition`（文档在主栏时宽度随侧栏变；在右栏时不变）合起来，通过编辑器的
[width-transition-layout](../../domains/editor/features/width-transition-layout/README.md) 注入键告诉编辑器“宽度正在过渡”：
正文仍逐帧按当时宽度换行，只是屏幕外的块暂不排版，过渡结束再一次排到最终宽度并保持阅读位置。

侧栏宽度手势由 `sidebarResizing` 明确起止；一整次拖动只发一对布局事务事件，松手、取消或卸载后结束拖动态，不能每帧重复“结束”。持久化适配器只写真正改变的偏好；`workspaceStageWidth` 等未持久化测量字段不应引发重复存储写入。完整 App 性能复演使用 `LINNYA_CONVERSATION_E2E_SCENARIO=sidebar-resize node scripts/e2e/conversation-navigation/run-electron-conversation-navigation-e2e.mjs`，可用 `LINNYA_RESIZE_TRACE` 指定本地 trace 输出路径。

文件树、项目列表、对话历史等具体 UI 仍在对应 domain 内。app/layout 不应该深入操作 workspace domain 内部树结构；确实涉及跨 domain 的同步，例如 conversationId 影响 VFS runtime context，应放在 app-level composable：

- `composables/useWorkspaceVfsRuntimeContextSync.ts`
- `functions/workspaceVfsRuntimeContext.ts`

### Sidebar 视觉边界

左侧侧边栏的跨 domain 组合面位于 `sidebar/WorkspaceSidebarSurface.vue`。它可以拼接 workspace 项目/文件树、conversation 对话列表和 app-level 导航动作，但不能把某个 domain 的业务规则搬进 layout store。

`WorkspaceSidebarSurface.vue` 只保留 app-level 串联职责，单文件必须保持在 700 行以内。这里虽然会组合 workspace 内容，但它不是 workspace domain：凡是同时拼接 conversation、knowledge base、plugin store 或 app navigation 的代码，都留在 `app/layout/sidebar`。

具体 UI 片段拆到 `sidebar/components/`：

- `SidebarListNav.vue`：列表态顶部导航入口；“新对话”固定在最上，其余入口按 `sidebarNavLayoutStore` 本机持久化的显隐和顺序清单渲染并支持直接拖动换位，隐藏项收进“更多”入口并汇总未读数；右键菜单和“更多”菜单拆在 `SidebarListNavMenus.vue`，自定义排序面板拆在 `SidebarCustomizePanel.vue`（复用 `shared/visibility-order-panel`）；
- `SidebarProjectNav.vue`：项目态顶部返回、分段切换、项目概览、定时任务、项目收件箱入口（含待处理角标）、搜索与新建菜单；
- `SidebarProjectList.vue`：列表态的「项目」分区，标题右侧新建项目，标题固定在滚动区顶部；
- `SidebarContent.vue`：列表态/项目态内容区拼装，会同时组合 workspace 文件树和 conversation 对话列表；
- `SidebarAssetPreview.vue`：文件树资源预览弹窗。

无项目历史列表只在 Header「全部历史对话」显式请求后展开，不从 `linnya-assistant` scope 自动推导；
切换 scope 清除展开意图，同 scope 选择历史仍保留列表。删除项目返回首页不能突然展开历史。
项目创建后复用只读目录刷新，保持旧节点挂载；`SidebarContent` 的 keyed TransitionGroup
让既有项目向下位移、新项目从顶部淡入。动效使用统一 motion token，遵循减少动态效果设置。

文件树点击打开、资源预览、项目删除确认等局部流程放在 `sidebar/composables/useSidebar*.ts`，避免主组合面继续膨胀。只有纯 workspace 的项目、文件树、菜单、拖放能力才放到 `domains/workspace/ui/sidebar`。

侧边栏壳层样式分工：

- `app/layout/styles/components/SidebarShell.css`：只负责固定定位、尺寸和壳层背景；
- `app/layout/styles/components/SidebarListNav.css`：侧栏列表态顶部导航入口的拖动落点提示线、菜单驻留底色与自定义面板外壳；
- `app/layout/styles/components/PaneDivider.css`：统一承接左、中、右 pane 的边界线、hover 强调线、拖拽热区和光标；左侧栏的分割线由 Sidebar 向上贯穿 Header，不得再单独绘制 Header 边界。同组分割线（Header 段与工作区段）一起高亮的状态由 `usePaneDividerGroupFeedback` 写成 `body` 上的类名，不用 `body:has(...)`：根元素上的 `:has()` 会让任何节点增删都触发整页相关样式重算，样式检查已禁止这种写法；
- `app/layout/styles/components/SidebarProjectGroup.css`：只承接 app-level 项目行与其内嵌 conversation 列表的组合样式；
- `app/layout/styles/components/SidebarConversationList.css`：承接对话列表在外层项目列表和项目页中的宿主组合样式；
- `domains/workspace/styles/components/WorkspaceSidebar.css`：侧边栏业务内容共享行模型与局部文字 token；
- `domains/workspace/styles/components/file-tree/*`：文件树容器、节点行、缩进、菜单和空状态；
- `domains/conversation/styles/components/SidebarChatList.css`：对话列表自身的状态、时间、More 菜单和展开/折叠文本操作。

侧边栏文字颜色必须使用 workspace sidebar 的局部 token，而不是在各子模块直接散落 `--color-text-tertiary`：

- 普通项文字：`--workspace-sidebar-label-color`；
- 分组/header 文字：`--workspace-sidebar-heading-color`；
- 时间、空状态、搜索图标等弱文字：`--workspace-sidebar-muted-color`；
- 搜索 placeholder：`--workspace-sidebar-placeholder-color`。

这些 token 定义在 `WorkspaceSidebar.css`，由全局 semantic token 推导。需要调整整个侧边栏文字深浅时，只改这组局部 token；不要分别改项目列表、对话列表和文件树，否则三套列表会再次出现视觉不一致。

对话列表的“展开显示 / 折叠显示”是文本型轻操作，不属于普通 row hover。hover 只允许文字变为 `--color-text-primary`，不能显示容器背景。

## 可测试规则

新增规则优先放进 `functions/` 并补单测。当前已有测试覆盖：

- layout state transitions；
- header pane geometry；
- sidebar 文件选中态展示；
- VFS runtime context 是否需要重载项目树。

组件层只做连接和展示，复杂判断不要散落在 template 或 watcher 里。

## 禁止事项

- 禁止新增旧式顶层视图字段或 `show*` 导航 action；
- 禁止 domain import `@/app/layout`；
- 禁止 UI 组件直接调用 file-manager 打开文档；
- 禁止 store watch 另一个 store 来 mirror 同一份语义；
- 禁止通过 `setTimeout` 或轮询等待 Vue DOM ready；
- 禁止折叠 pane 时卸载文档 runtime；
- 禁止把 scope、conversationId、draft conversation 写入 `layoutStore`；
- 禁止把不好归类的代码放进 `utils/helpers/common`。

## 常用验收

```bash
# app/layout 内不应重新出现旧顶层导航入口
rg "activeView|useActiveViewLayoutSync|safeSwitchView|uiStore\\.show(Editor|Sheet|Slides|ProjectWorkspace|LinnyaAssistantWorkspace|KnowledgeBase|ProjectSetup)|currentDocumentId|setCurrentDocumentContext" apps/renderer/app/layout -g'*.ts' -g'*.vue' -g'*.js'

# domain 不应反向依赖 app/layout
rg "from ['\\\"]@/app/layout|useLayoutStore" apps/renderer/domains -g'*.vue' -g'*.ts' -g'*.js'

# file-manager 不应恢复视图 watch 或 editor 轮询
rg "waitForEditorInstance|Editor instance not ready within timeout|viewSwitchWatcher|setInterval\\(.*getEditor" apps/renderer/domains/workspace/services/file-manager apps/renderer/app/layout/orchestration -g'*.ts' -g'*.js'

# layout 纯函数测试
npm test -- apps/renderer/app/layout/functions/headerPaneGeometry.test.ts apps/renderer/app/layout/functions/layoutStateTransitions.test.ts apps/renderer/app/layout/functions/workspaceVfsRuntimeContext.test.ts
```

完整前端构建仍以 `npm run build:frontend` 为准。

文档内目标跳转 `openDocumentTarget` 同样支持有 `fileSessionType` 的可编辑插件：旧 surface 仍挂载时先保存并 deactivate，再挂载目标 surface、等待 ready、激活文件会话。定位参数通过 `payload.navigationParameters` 交给 handler；没有 file session 的只读 runtime 文档继续调用 runtime loader。保存失败不得先卸载旧 surface。

Workspace context 对外使用文档 `nodeType`；file-manager 的 `fileSessionType` 由注册表转换。
两者可能不同，直接透传会使 Conversation 找不到插件的选区、摘要与文稿片段 provider。

统一节点删除通过 `workspaceNodeDeletion` 组合当前引用影响与既有单项/批量确认，只展示一个应用内确认框。完整后代范围由 Backend Workspace owner 提供，提醒排除本次一起删除的来源；取消返回明确 cancelled，不删除、不切页、不显示成功。引用风险文案在 Workspace message catalog 中维护。
