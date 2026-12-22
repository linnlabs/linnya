# Linnya 工程地图

> 本文件只回答四个问题：Linnya 是什么，核心模块在哪里，数据如何流动，修改前该读什么。产品定义与长期愿景见[产品模型总览](./docs/product-model-overview.md)；具体实现以 owner 的公开合同、代码和相邻 README 为准。

## 1. Linnya 是什么

**Linnya 是一个以 Agent 为中心的文档数据库。** 用户的项目和文档进入统一逻辑数据库，由 VFS 投影成 Agent 可操作的路径；Agent 在真实的 Conversation 工作目录中运行，通过稳定的文件工具、Shell、插件 CLI 和 Skill 处理内容。

仓库中的产品由三部分组成：

- **Linnya Core**：Renderer、App Server、App Host、Workspace/VFS、Conversation、模型接入、基础工具和插件宿主。
- **Linnkit**：独立发布的通用 Agent framework；本仓只通过精确 npm 版本 `@linnlabs/linnkit` 使用，不包含或回连其源码。
- **插件**：在 Core 提供的合同上增加文档类型、界面、Agent、工具、CLI、Skill 和数据库表。公开仓包含已批准开放的官方插件，但插件业务语义不属于 Core。

产品概念、存储模型、基础工具面和插件接入原则统一从[产品模型总览](./docs/product-model-overview.md)开始阅读。

## 2. 运行边界

用户请求从 Renderer / Conversation 进入 App Server，App Host 使用 Linnkit 运行 Agent 并调用模型或工具；RuntimeEvent 被持久化并通过 SSE 投影回 Renderer。文件选择、窗口等桌面能力另走 Preload/IPC，由 Electron Main 提供；Main 不拥有业务数据库或 Agent loop。

继续阅读：[后端总图](./src/README.md)、[Conversation 全链路规范](./docs/conversation-platform/README.md)、[跨进程 DTO 与 Schema](./packages/schemas/README.md)。

## 3. 前端：Renderer 与 Conversation

[`apps/renderer`](./apps/renderer/domains/README.md) 是 Vue Renderer。`app/` 负责启动、布局和场景装配，`domains/` 拥有业务前端，`shared/` 只放稳定的跨域基础能力。

Agent 产品的主要前端是 [`domains/conversation`](./apps/renderer/domains/conversation/docs/README.md)，它负责：

- 输入、模型选择、运行控制和 Conversation 历史；
- HTTP/SSE 事件接纳、消息投影、工具卡、Subrun 与虚拟化时间线；
- 把 Backend 的正式 DTO 投影成 UI 状态，而不是重新解释 Runtime 或数据库事实。

修改身份、事件、持久化、实时/历史一致性时，先读根级 [Conversation Platform](./docs/conversation-platform/README.md)；只改 Renderer 实现时，再读 Conversation 域内导航。Vue 组件应保持薄，业务规则放 `functions/`，流程放 `orchestration/`，store 只持有状态并暴露 action/selector。

Workspace 树、编辑器、Knowledge 和模型配置等其他前端 owner 从 [Renderer domains 地图](./apps/renderer/domains/README.md)进入。

前端调试与本机界面验收优先使用隔离的 [Desktop 开发探针](./scripts/development/features/desktop-probe/README.md)（`pnpm -s probe`），用快照定位、用元素截图取证，拖动用逐步采样。

## 4. 后端：App Server、数据库与 Workspace

### 4.1 后端进程

[`src/app-hosts/linnya/app-server-runtime`](./src/app-hosts/linnya/app-server-runtime/README.md) 是业务 Backend 的生产组合根，拥有数据库、Agent、HTTP/SSE 和插件 Backend。[`src/app-hosts/linnya`](./src/app-hosts/linnya/README.md) 负责把 Linnkit 的 ports/protocol 装配成 Linnya 产品。

[`src/electron-main`](./src/electron-main/README.md) 是 Desktop Host：负责 Electron 生命周期、窗口、Preload/IPC、操作系统能力和 App Server 进程管理。不要因为部分后端实现仍位于 `src/electron-main/services` 或 `routes` 就把业务 owner 写回 Electron Main。

### 4.2 数据与存储边界

术语先读[Workspace、Project 与导航上下文](./docs/product-model-overview.md#20-workspaceproject-与导航上下文)：数据工作区是整套持久化数据的运行边界，Project 是其中的业务容器，VFS 是项目文档树的路径投影。项目生命周期从 [`domains/projects`](./src/domains/projects/README.md) 进入；界面当前项目归 [`app/navigation`](./apps/renderer/app/navigation/README.md)，不能用物理 Workspace root 表达。

Linnya 是统一逻辑数据库，但不同数据有各自的物理落点和 owner：

- **Workspace SQLite**：保存项目树、Conversation 执行事实以及 Core/插件的结构化状态。[Workspace/VFS](./src/features/workspace/vfs/README.md) 拥有文档树和路径投影，[EventStore](./src/app-hosts/linnya/adapters/persistence/event-store/README.md) 拥有 Conversation 事实，各业务 domain/插件拥有自己的数据。
- **受管文件存储**：保存资产字节、Conversation 过程文件和超长工具输出；分别从 [Assets](./src/domains/assets/README.md)、[conversation-files](./src/domains/conversation-files/README.md) 和 [ToolOutputStore](./src/tools/tool_output/README.md) 进入。
- **Knowledge 存储**：由 [Knowledge Base](./packages/plugins/knowledge/README.md) 统一编排 SQLite 元数据、Qdrant 向量和原文文件，不属于 Workspace VFS。
- **凭据**：API Key、OAuth 等只进入应用 profile 的私有文件凭据存储；不得进入 Workspace、Renderer、日志或数据库导出。

只记三条规则：Renderer 不直接访问数据库或物理路径；App Server 是业务存储的运行 owner；连接与迁移由 [`DatabaseService`](./src/electron-main/services/database.ts) 管理，具体读写必须回到对应 domain repository/用例，禁止跨 domain 直接写 SQL。项目文档树由 VFS 投影为 `workspace:/...`，Agent 只通过正式工具访问。

## 5. Agent 系统

Agent 相关改动先判断属于以下哪一层：

| 层 | 负责什么 | 第一入口 |
| --- | --- | --- |
| Linnkit core loop | Graph、Run、LLM/tool loop、RuntimeEvent、上下文、child run 和通用 ports | [独立 Linnkit 仓](https://github.com/linnlabs/linnkit) |
| Linnya App Host | 请求接纳、Flow、Runtime 装配、持久化、Realtime、ToolContext 和产品 capability 注入 | [`src/app-hosts/linnya/README.md`](./src/app-hosts/linnya/README.md) |
| Agent 定义 | 有哪些 Agent、prompt、task、工具白名单、模型与 step policy | [`agent-registry`](./src/app-hosts/linnya/agent-registry/README.md) |
| 一次性 AI 调用 | 无工具、无历史的文字生成，用途登记、模型选择、重试与计量 | [AI 调用规范](./docs/development/ai-calls.md) |
| 模型目录 | 有哪些模型和端点、配置是否合法、凭据引用是什么 | [`model-catalog`](./src/domains/model-catalog/README.md) |
| Provider 推理 | route 合同、Provider SDK、request/stream/usage/continuation 映射 | [`model-inference`](./src/domains/model-inference/README.md) 与 [`inference adapter`](./src/app-hosts/linnya/adapters/inference/README.md) |
| Agent 工具 | Linnya 的 Workspace、Knowledge、Web、Agent control 等具体能力 | [`src/tools/README.md`](./src/tools/README.md) |

一句话区分：**Linnkit 决定 Agent 一般怎样运行；App Host 决定通用运行时怎样接入 Linnya；Agent Registry 决定运行哪个产品 Agent；Provider adapter 决定本次模型请求怎样落到厂商协议。** 产品特判不能进入 Linnkit，Provider SDK 也不能进入 Renderer、Model Catalog 或 Agent 定义。

### Command / Shell

`shell` 与 `process` 是 Agent 操作宿主命令和插件 CLI 的基础能力，也是权限、进程、输出、审批与 Conversation 工作目录交汇最密集的工具。修改前按以下顺序阅读：

1. [`Commands domain`](./src/domains/commands/README.md)：完整架构、owner、权限、执行与输出生命周期；
2. [`Shell tool`](./src/tools/commands/shell/README.md)：模型可见合同和启动语义；
3. [`Process tool`](./src/tools/commands/process/README.md)：长进程续读、输入、等待和终止；
4. [`Plugin CLI bridge`](./src/app-hosts/linnya/application/plugin-cli-shell-bridge/README.md)：Shell 如何调用当前 App 中已启用插件的 CLI。

Command 不是普通 `child_process` 包装。不要绕过 Commands domain 直接启动进程、自己实现审批、拼接输出路径或为某个插件增加专属 Shell 字段。

## 6. Linnya Core 与插件

Core 只提供 `platform` 能力和稳定扩展合同，不持有 Slides、Canvas 等具体插件的 ID、表名、Prompt、Agent 或业务分支。插件可以同时贡献 backend、renderer、shared schema、文档类型、数据库 migration、Agent、工具、CLI、Skill 与 artifact，并独立版本化和发布。

开发入口：

- 插件是否成立、如何接入、运行和发布：[`docs/plugins/README.md`](./docs/plugins/README.md)
- Host 对插件开放的窄合同：[`packages/plugin-host-contract/README.md`](./packages/plugin-host-contract/README.md)
- 开放官方插件实现：[`packages/plugins`](./packages/plugins)
- 插件共用的 Renderer 基础 UI：[`packages/renderer-ui/README.md`](./packages/renderer-ui/README.md)

Host 不 deep import 插件内部实现；插件不 deep import Host 内部。新增文档类型优先贡献 VFS 投影、CLI 和 Skill，不为每个插件扩张 Agent 基础工具面。

## 7. 技术与开发入口

| 主题 | 当前实现 / 文档 |
| --- | --- |
| Renderer | Vue 3、Pinia、Vite；模块解析、独立 `vue-tsc` 与前端 owner 见 [Renderer domains](./apps/renderer/domains/README.md) |
| Backend | Node.js 24、TypeScript、Express、独立 App Server；见[后端导航](./src/README.md) |
| Desktop | Electron Main + Preload/IPC；业务流式接口使用 localhost HTTP/SSE |
| 数据 | `better-sqlite3`、Qdrant、受管文件存储；跨边界只传稳定 identity/DTO |
| 前后端合同 | [`packages/schemas`](./packages/schemas/README.md)；外部数据进入可信代码前必须执行 schema parse |
| 构建、测试、本机配置 | [`docs/development/README.md`](./docs/development/README.md) |
| 打包与测试选择 | [`docs/development/build-and-test.md`](./docs/development/build-and-test.md) |
| 文档位置与 README 规范 | [`docs/development/documentation.md`](./docs/development/documentation.md) |
| 共享实现放哪里、不重复实现 | [`docs/development/code-quality.md`](./docs/development/code-quality.md) |
| 要做某件事时，已有机制和规范在哪 | [`docs/development/conventions-index.md`](./docs/development/conventions-index.md) |

修改前先在[开发规范总目录](./docs/development/conventions-index.md)按要做的事查已有机制，再定位唯一 owner，阅读相邻 README、公开 index、schema 和调用链。新写函数或流程前先查是否已有共享实现；同一条规则只保留一份。跨 domain 协作只走窄 public contract、port、registry、event 或 app-level orchestration；禁止 `any`、不安全断言、旧合同双读和无业务含义的 fallback。完成后运行目标 owner 的最小真实 gate并检查 `git diff --check`，架构、目录、合同或工作流变化同步更新 owner 文档。

## 8. 常用共享能力（要做什么 → 用哪个入口）

写控件、浮层、动效、小工具、时间/大小展示或数据库事务前先复用下表公开入口；适用边界与例外以右列 owner 文档为准：

| 要做什么 | 用哪个入口 | Owner 文档 |
| --- | --- | --- |
| 普通按钮、关闭/操作纯图标按钮、行内文字按钮、确认取消组、工具条按钮与工具条下拉 | `@linnya/renderer-ui`：`BaseButton`、`IconButton`、`LinkButton`、`ActionButtons`、`ToolbarButton`、`ToolbarColorButton`、`ToolbarMenuButton`、`containsWithControlledPopups` | [操作按钮](./packages/renderer-ui/docs/usage-guide.md#操作按钮) · [浮动工具条](./packages/renderer-ui/README.md#浮动工具条) |
| 单行文本、就地重命名、密文、多行输入与自动增高 | `@linnya/renderer-ui`：`CustomTextInput`、`InlineTextInput`、`SecretInput`、`CustomTextarea`、`applyTextareaAutoResize` | [输入框](./packages/renderer-ui/docs/usage-guide.md#输入框) |
| 步进数字输入、有界数值滑块 | `@linnya/renderer-ui`：`CustomNumberInput`、`CustomSlider` | [范围滑块](./packages/renderer-ui/README.md#范围滑块) · [组件家族对照表](./packages/renderer-ui/docs/usage-guide.md#组件家族与防绕行对照表) |
| 复选、单选、开关、分段标签页、实体标签 | `@linnya/renderer-ui`：`CustomCheckbox`、`CustomRadio`、`Switch`、`SegmentedTabs`、`TagChip` | [选择控件的节点扩展](./packages/renderer-ui/docs/usage-guide.md#选择控件的节点扩展) |
| 选择器、动作菜单、自定义下拉面板与表面、菜单进出场 | `@linnya/renderer-ui`：`CustomSelect`、`DropdownPanel`、`DropdownTransition`、`BaseDropdown`、`DROPDOWN_SURFACE_CLASSES` | [选择菜单与浮层](./packages/renderer-ui/README.md#选择菜单与浮层) |
| 贴着元素或坐标弹出浮层、翻转收边 | `@linnya/renderer-ui`：`useAnchoredPosition`、`createPointAnchor`、`anchoredMotionDirection` | [锚定浮层定位](./packages/renderer-ui/README.md#锚定浮层定位) |
| 编辑器或对话输入框光标旁显示候选（斜杠、@ 引用、文献菜单） | `@/shared/suggestion-popup`：`SuggestionPopup`、`createSuggestionPopupRenderer`；`@linnya/renderer-ui`：`CustomSelect` | [建议菜单外壳](./apps/renderer/shared/suggestion-popup/README.md#规则) |
| 居中弹窗、确认对话框、带关闭按钮的可拖拽面板、大图预览 | `@linnya/renderer-ui`：`Modal`、`AlertDialog`、`DraggablePanel`、`ImagePreviewModal`（自定义头部关闭钮配 `IconButton`） | [模态框内容与滚动](./packages/renderer-ui/docs/usage-guide.md#模态框内容与滚动) · [可拖拽面板](./packages/renderer-ui/README.md#可拖拽面板) |
| 悬停/键盘提示气泡（替代图标按钮原生 title） | `@linnya/renderer-ui`：`HoverTooltip`、`useHoverTooltipService`、`data-linnya-tooltip`（须配无障碍名称） | [悬浮提示](./packages/renderer-ui/README.md#悬浮提示) |
| 模态/临时浮层 Escape、遮罩点击、焦点栈与层级 | `@linnya/renderer-ui`：`useModalOverlay`、`useEscapeLayer`、`isModalOverlayOpen`、`rendererUiOverlayLayer` | [浮层栈](./packages/renderer-ui/README.md#浮层栈) · [Overlay 层级](./packages/renderer-ui/README.md#overlay-层级) |
| 侧栏入口、设置窗导航、主从界面左侧的条目列表 | `@linnya/renderer-ui`：`NavList`、`NavListItem` | [导航列表](./packages/renderer-ui/README.md#导航列表) |
| 顶部命令条、选区/属性浮动工具条与分组分隔 | `@linnya/renderer-ui`：`CommandBar`、`FloatingToolbar`、`ToolbarGroup` | [CommandBar](./packages/renderer-ui/docs/usage-guide.md#commandbar) · [FloatingToolbar](./packages/renderer-ui/docs/usage-guide.md#floatingtoolbar-与-toolbargroup) |
| 日期/时间选择、月历、色板、轻量文本浮层 | `@linnya/renderer-ui`：`SimpleDatePicker`、`TimePicker`、`MonthCalendar`、`ColorPickerPanel`、`TextPopover` | [日期与时间](./packages/renderer-ui/README.md#日期与时间) · [颜色选择](./packages/renderer-ui/README.md#颜色选择) |
| 全局通知（宿主走 app/notification，插件走 showWorkspaceNotification）、复制反馈、加载骨架、字数、区块头、回到底部、页面滚动条 | `@linnya/renderer-ui`：`NotificationBar`、`useCopyFeedback`、`Skeleton`、`SkeletonRows`、`SkeletonBlock`、`CharacterCount`、`PageSectionHeader`、`ScrollToBottomButton`；`@linnya/renderer-ui/scroll`：`useOverlayScrollViewport` | [通知展示](./packages/renderer-ui/README.md#通知展示) · [滚动条](./packages/renderer-ui/docs/usage-guide.md#滚动条) |
| 浮层与对话框进出场动效（菜单与下拉直接复用组件内置过渡，不另写） | `@linnya/renderer-ui/tokens.css`：`--popup-enter-down`、`--popup-enter-up`、`--popup-enter-left`、`--popup-enter-right`、`--popup-transition-enter`、`--modal-hidden`、`--modal-transition-enter` | [浮层、提示与细节反馈](./packages/renderer-ui/docs/design.md#74-浮层提示与细节反馈) |
| 渲染端延迟、轮询、按帧合并与动画循环（禁裸定时器） | `@linnya/renderer-ui`：`useTimer`、`useRepeatingTimer`、`useFrameBatch`、`useFrameLoop`、`createTimer` | [界面时序](./packages/renderer-ui/README.md#界面时序) |
| 平台通用图标与品牌/加载图标（禁手写重复 SVG） | `@linnya/renderer-ui/icons`：`CloseIcon`、`LinnyaIcon`、`LinnyaLoadingIcon` | [公开入口](./packages/renderer-ui/README.md#公开入口) · [Linnya 品牌图标](./packages/renderer-ui/docs/usage-guide.md#linnya-品牌图标) |
| 判断非空纯对象（排除数组）或广义对象（含数组/实例） | `@linnya/foundation`：`isRecord`、`isObjectLike` | [Foundation 已有能力](./packages/foundation/README.md#已有能力) |
| 数值区间钳制、异步等待若干毫秒、统计换行符数量 | `@linnya/foundation`：`clamp`、`sleep`、`countNewlines` | [Foundation 已有能力](./packages/foundation/README.md#已有能力) |
| 后端或跨端原样取错误消息（不生成业务文案） | `@linnya/foundation`：`errorToString` | [Foundation 已有能力](./packages/foundation/README.md#已有能力) |
| 界面显示历史时间、存储字节大小与本地化文案 | `@app/localization`：`useHistoryTime`、`formatStorageBytes`、`useLocalization` | [文案规则](./apps/renderer/app/localization/README.md#文案规则) |
| 跨端历史时间、完整时刻与带本地时区偏移的 Agent 时间戳 | `@app/schemas`：`formatHistoryTime`、`formatHistoryDateTime`、`formatAgentTimestamp` | [Schemas 模块定位](./packages/schemas/README.md#1-模块定位) |
| 中英文词字计数截短、块短引用编码与校验 | `@app/schemas`：`countTextUnitsZhEn`、`sliceTextByUnitsZhEn`、`refIdFromDigest`、`normalizeRef` | [Markdown 图片合同](./packages/schemas/README.md#markdown-图片合同) |
| 颜色解析、OKLCH 转换、WCAG 对比度、色差与配色生成/检查 | `@linnya/color-core`：`parseColor`、`contrastRatio`、`rgbToOklch`、`oklchToRgb`、`deltaEOK`；`@linnya/color-core/palette`：`suggestPalettes`、`checkPalette` | [Color Core 公开入口](./packages/color-core/README.md#公开入口) · [取色与配色](./packages/color-core/README.md#取色与配色linnyacolor-corepalette) |
| 纯文本与行级 Unified Diff、差异统计 | `@linnya/text-diff-core`：`computeUnifiedLineDiff`、`computePlainTextDiff`、`computeDiffStats` | [Text Diff Core 边界](./packages/text-diff-core/README.md#边界) |
| Markdown 严格校验、双向转换与只读正文预览 | `@linnya/markdown-document-core`：`parseMarkdownDocument`、`serializeMarkdownDocument`、`PORTABLE_MARKDOWN_TABLE_CELL_BLOCK_TYPES`、`isPortableMarkdownTableCellBlock`；`@linnya/markdown-document-core/validation`：`assertMarkdownDocument`；`@linnya/markdown-document-core/workspace-preview`：`createWorkspaceMarkdownPreview` | [Markdown Document Core](./packages/markdown-document-core/README.md#正式正文与可逆投影) · [正文预览](./packages/markdown-document-core/README.md#正式-workspace-正文预览) |
| 后端写入对话工作目录子文件夹前创建并拒绝符号链接 | `src/app-hosts/linnya/adapters/conversation-subdirectory`：`ensureConversationSubdirectory` | [对话工作目录的子文件夹](./src/app-hosts/linnya/adapters/conversation-subdirectory/README.md#对话工作目录的子文件夹) |
| Workspace SQLite 写事务（immediate 锁）与试做后整体回滚预览 | `src/infra/sqlite/workspaceWriteTransaction`：`createWorkspaceWriteTransaction`、`createPluginWorkspaceWriteTransaction`；`src/shared/database/previewInRolledBackTransaction`：`previewInRolledBackTransaction` | [写事务源码](./src/infra/sqlite/workspaceWriteTransaction.ts) · [回滚预览源码](./src/shared/database/previewInRolledBackTransaction.ts) · [共享实现门禁](./docs/development/code-quality.md#5-门禁) |
