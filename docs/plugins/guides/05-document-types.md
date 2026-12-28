# 05 · 文档类型插件

> 适用场景：插件拥有自己的文件格式（自带后缀），需要创建/打开/写入/读取/搜索全链路。

文档格式插件需要**同时**声明前端 document type 和后端 document type hook。

## 前端 DocumentTypeContribution

负责：

- 文件树与新建菜单的展示名、图标和排序。
- active document type、file session type、create request type。
- surface component。
- file handler。
- 跨插件引用实体声明。

host UI（工具卡、header、pageContext 等）显示文档类型信息时必须从 documentType 注册表读取 label/icon，**不要**在组件里按类型字符串写 switch（审计 F-08 为现存反例）。

这里的 surface 是通用 **Document Surface** contribution。平台 Markdown 文档的具体实现名为 `MarkdownDocumentSurface`，其 Tiptap/ProseMirror 实例通过独立的 `markdownDocumentEditorRuntimePort` 交给 Markdown file handler；这个 port 不是插件合同。插件应拥有自己的 renderer runtime，并在通用 surface ready 后由本类型 file handler 完成进一步准入。

有本地可编辑状态的文档应贡献 `fileSessionType` 与 `fileHandler`，复用 Host 的保存→关闭→切换／窗口关闭流程。`documentRuntimeLoaders` 只加载运行时，不能代替离开前保存。工具卡的 `openDocumentTarget` 对 file session 同样走保存生命周期，并把定位参数放入 `payload.navigationParameters`。参数由各文档类型自己定义，只有 `recordId` 是通用的：通过 `projectWorkItems` 提供任务的文档类型必须认它，总览不知道具体是哪种表，只会用它打开某一条记录。插件的 `save` 只有在修改持久化后才返回成功；自动保存若需要保留输入所有权，可以返回 false 延后，不能先清掉 dirty。

## 后端 DocumentTypeBackendHook

类型契约真源在契约包 `packages/plugin-host-contract/backend/documentTypeBackendHook.ts`（插件经 `@plugin/backend/documentTypeBackendHook` 消费）；宿主注册表在 `src/plugin-sdk/backend/documentTypeBackendHook.ts`。hook 负责：

- `createDocument` / `writeDocument` / `duplicateDocument`：创建、写入、复制。`createDocument` / `writeDocument` 的参数可带 `recordDocumentChange`（文件工具调用时由 Host 绑定执行者与项目）：插件在新建或提交版本的同一事务里登记一次，`afterRef` 用自己的版本身份，文档历史据此说出每一版是谁改的；只写草稿等未产生版本的改动由 Host 记操作摘要。插件可在写入结果报告 `changed`；确认无变化时返回 `false`，不登记版本，Host 也不记操作摘要。
- `readDocument`：给 `read_file(view="document")` 的结构化读取模式读取。
- `readVfsContent`：给 VFS/read/grep 读取事实文本。
- `readEditorDocument` / `writeEditorDocument`：编辑器 surface 的读写入口（与给 tool/VFS 用的 `readDocument`/`readVfsContent` 是不同入口，sheet/slides 均实现）。
- `readProjectCharCount`：项目字符统计。
- `fileExtension` / `systemView`：文件后缀与系统视图。

## 关键边界

### 可选文档历史

后端 hook 的 `history` 提供元数据 list 和带 expectedCurrentVersionId 的 restore，公共类型位于
`@plugin/backend/documentHistory`。list 必须来自单次一致快照；恢复编译前与事务提交时都校验 current，
成功恢复新建版本并发布标准文档更新事件，不倒退当前指针。Host 只校验和分发，不读插件版本载荷。
`linnya restore` 也走同一能力，按保留列表中的版本号选择目标，使用命令桥提供的执行者。依赖真实编辑会话的类型应保持原有校验。
Renderer 同一文档类型可贡献 `historyPreviewComponent`，接收 documentId/versionId，承担只读预览及资源释放。
组件按历史面板给的高度排版并自行滚动，不写死高度，否则矮窗口里会盖住底部的恢复按钮。
Core Header 自动提供统一 More 入口和面板。未启用或缺少贡献时不显示，后端也必须通过 enabled hook 分派。
完整身份、分层保留与错误合同见 [文档历史](../../../src/domains/document-history/README.md)。

### 可选版本对比（versionDiff）

后端 hook 还可贡献只读 `versionDiff`（`DocumentVersionDiffCapability`，合同在 `@plugin/backend/documentVersionDiff`，共享纯文本行/词差异引擎见 [Text Diff Core](../../../packages/text-diff-core/README.md)）：

- **职责分离**：`versionDiff` 只服务无恢复副作用的 `linnya history` / `linnya diff`（对话 Shell 与外部终端都能运行），不读写数据库也不修改 `DocumentHistoryCapability` 面板语义；`listRetained` 返回全量仍保留的已提交版本（不经面板精选裁剪），可透传 owner 真实产生原因（`revisionKind`）和未提交草稿标记（`hasPendingChanges`）。
- **原子双版投影**：`resolveAndReadDiffPair` 必须在文档 owner 自己的单次只读事务或并发安全作用域内解析目标版本并读取两版快照，禁止外层先 `list` 再分次读取，防止窗口期版本清理或重链造成错配；版本解析复用宿主导出的 `resolveDocumentDiffVersionPair` 与 `DocumentVersionDiffError`（区分 `no_previous_version`、`version_not_found`、`invalid_version_range`、`version_corrupt`、`mode_unsupported` 等错误码）。
- **模式与等价声明**：支持 `normalized`（默认，只比较语义或用户可见规范字段）与可选 `raw`；每次返回必须附带 `comparedScope` 与 `equivalenceNotice`，明确说明比较对象与被忽略项（例如内部锚点、几何排布、未提交 pending 修订）。
- **有界摘要与身份脱敏**：可选 `domainSummary` 必须服从 `DocumentDiffDomainSummarySchema`（带 `kind`/`schemaVersion`/`truncated`/`totalItemCount`/`omittedItemCount` 及纯 JSON 载荷，总长不超过 64 KiB UTF-8），且在 `normalized` 与 `raw` 模式下都遵循 owner 既定脱敏规则（绝不把内部 `conversationId` 或 `runId` 泄漏进跨文档输出）。

### 可选评论（comments）

后端 hook 贡献 `comments`（[`DocumentCommentsCapability`](../../../packages/plugin-host-contract/backend/documentComments.ts)）后，这种文档就能写评论。插件只回答“这些编号现在叫什么、是什么文字、排在哪”：

- 一次给全部编号，插件用一次查询读完，不逐个查整份文档；只读，不开事务。
- 已经没有的、进了插件自己回收站的不返回，评论会写明内容已删除，恢复后自动接回。
- `text` 给现在的全部文字，写评论和读取时都用它判断原文有没有改动。同样的内容每次要给出同样的文字。

存储、权限、回复、撤回与通知由 Host 提供，插件不建评论表。完整规则见 [评论](../../../src/domains/comments/README.md)。

### 通用读写

- **创建和写入必须走 enabled hook**。插件未启用或未安装时，宿主应报告「不支持/插件不可用」，不能保存错误格式。
- **节点名称由 Host 统一处理。** `createNode` / `renameNode` 会把路径分隔符换成“-”，以返回的节点为准；插件自己的表单让用户填名称时，提交前用 `@app/schemas` 的 `normalizeWorkspaceNodeName` 判空，见[节点名称](../../../src/features/workspace/README.md#节点名称)。
- **插件生命周期的原子性由 hook 自己负责。** Host 不会在 `better-sqlite3` 同步事务回调里 `await createDocument` / `duplicateDocument`；插件必须在 hook 内原子维护节点、私有内容和事实文本快照。永久内建 Markdown provider 则由 Host 在同步事务内同时提交节点和正文。
- **读取入口不得在 hook 前写核心类型白名单**。`read_file(view="document")`、普通 `read_file`/grep/VFS、workspace metadata 和引用解析都必须先确认 workspace node 存在，再按核心 reader 或已注册 `DocumentTypeBackendHook` 分发；未知插件类型返回明确诊断，不能被 host 提前判成 `Document not found`。
- **Editor 入口不能把 hook 缺失解释为 Markdown。** Host resolver 会先匹配永久内建 Markdown provider，再匹配插件 Editor hook；未知类型、插件禁用或缺少 `readEditorDocument` / `writeEditorDocument` 时必须明确拒绝，防止非 Markdown 节点误写 `document_versions`。
- **通用文件写入同样只按正式节点类型分派。** `write_file` / `edit_file` 在 VFS 已解析出节点后，Host resolver 才选择内建 Markdown provider 或插件 `writeDocument`；不得根据 `.md` 后缀、`text/markdown` MIME 或预览正文猜测文档身份。插件、Web、Knowledge 与会话文件都可以返回 Markdown 格式文本，但不会因此进入平台 Markdown 的版本和 pending 生命周期。
- **只有缺失路径创建可以按扩展名选 provider。** 此时还没有节点身份，Host 依据插件声明的 `fileExtension(s)` 或内建 Markdown 创建约定选择 `createDocument`；创建成功后立刻以持久化节点类型为准。插件 hook 必须原子提交节点、私有正文和事实文本快照，Host 不为异步 hook 包伪同步事务。
- 通用 workspace tools、VFS、read/grep/create/write 不 import 具体插件实现，只按文档类型查询 hook。Markdown 是无插件的平台默认格式；任何其他文档类型都必须由已装配插件的 `DocumentTypeBackendHook` 提供，不能因为下游仓库里存在源码就把它当作平台内建格式。
- VFS / read / grep 的节点可见性与禁用文案走**统一的插件节点访问策略**，由 `formatOwnershipCatalog` + 插件运行态驱动；禁止按具体插件硬编码节点类型分支。新代码一律引用 `pluginWorkspaceVfsNodeTypeAccessPolicy.ts` 这份通用实现。
- `ownedFileTypes` 是格式归属目录，插件 missing 时仍可用于提示「这个文件由哪个插件支持」。
- 读取和搜索既有事实可以走 host 的 `workspace_node_text_snapshots` 降级。这个快照只服务 read/grep，不代表插件可以编辑。
- 插件启用时，创建和更新应同步写入事实文本快照，建议由插件自己的 DocumentService 在同一事务里保存。
- `workspace:create-document` 的默认名称来自 hook 的 `displayName` / `fileExtension`，不在 workspace IPC 里按具体插件写“未命名演示文稿”这类字符串。
- AI project metadata 与前端引用不维护“Markdown + 某个插件类型”的二元模型：文档类型、图标、可定位引用能力都从 document type registry / document reference runtime 读取。新增文档类型时，Host 不应再改 conversation 组件里的 switch。

## ToolContext 派生（与通用工具协作时）

宿主工具调用 hook 前若需要派生 `ToolContext`（例如补 `workspaceService`），必须使用 `derivePluginAwareToolContext`，禁止 `{ ...context }` 裸 spread——细则见 [07 工具与 ToolContext](./07-tools.md)。

hook 实现侧的纪律：**不要从 `ToolContext` 公开插件专属 service 后门，也不要自建全局缓存实例**。Document hook 不经过 tool decorator；需要文档服务时，应基于 hook 收到的 `databaseService` / `workspaceService` 构造无状态服务，或消费插件自己的 runtime effect 绑定。能由同一 SQLite 与 workspace port 重新构造的轻量 document service 不属于 fallback；真正危险的是“绑定缺失就 new 一个全局单例并缓存”，那会制造双实例和状态分裂。

平台 Markdown 遵守同一装配纪律：它是永久内建 provider，不是插件，但其 store/normalizer 也不进入 ToolContext。Host adapter 基于本次调用的正式数据库构造短生命周期 provider。`text/markdown` 预览无需也不得构造该 provider；只有正式文档节点身份或缺失路径的明确 Markdown 创建声明才进入有状态文档链。

## 只读文档预览与稳定引用

用户看到的“引用”（在正文或输入框里用 `@` 关联文档，悬停出预览、点击跳转）、对话里的文档引用和画布文档卡，共用这一套平台合同。插件可以站在两侧：作为**提供方**让自己的文档类型能被预览，作为**消费方**预览别的文档。共同 DTO 在 `@app/schemas`，图片是受限 data URI，不公开磁盘路径。实现及边界见 [文档预览](../../../src/domains/document-preview/README.md)，Renderer 侧的读取、悬停展开与打开动作见 [Renderer 文档预览](../../../apps/renderer/app/workflows/document-preview/README.md)。

### 提供方：让自己的文档能被预览

后端 hook 可贡献 `preview`：`getRevision` 返回正文 owner 的真实版本，`render` 返回按正式 schema 校验的封面图片、摘要与可选只读详情数据。`getRevision` 每次读取都会被调用（命中缓存时也要靠它确认版本），要便宜。出封面图的类型收到的宽度和像素比已由 Host 归到固定档位（宽度 320/640/1280/1600，像素比 1 或 2），消费方按容器宽度缩放显示，所以不要假设它等于某张卡片的实际宽度；内容与尺寸无关的类型可声明 `sizeIndependent: true`，各入口共用同一份结果。Host 只做身份/项目检查、派生缓存和启停分发，不解释插件内部模型。Markdown 内建 provider、Slides 第一页与 Canvas 的 provider 已接入。

Renderer 文档类型可贡献 `readonlyPreviewComponent`，作为详情档的可选增强，接收 documentId/projectId；预览带封面图时还会收到可选的 `cover`（`{ dataUri, widthPx, heightPx }`，即挂载前显示的那张），自己的画面出来之前先在同一位置显示它，换成详情时就不会空白一下。悬停预览露出后尺寸不再变（最高 380，下文在预览内滚动），组件应接在封面原位、不撑高面板。消费者只在用户进入预览（指针或键盘焦点）或近景时挂载，离开、换目标或插件不可用时卸载；组件必须只读、核对范围并自行释放资源，不绑定可写 file session，也不连接编辑 store。静态封面和摘要仍走后端 `preview` 数据，不能为远景卡片批量挂载实时组件。参考实现是 Slides 的只读翻页详情（[presentationPreview](../../../packages/plugins/slides/src/renderer/features/presentationPreview/README.md)）。

### 消费方：预览别的文档

按呈现需要二选一：

1. **读取数据，自己呈现。** Backend 用 `@plugin/backend/documentPreview.createDocumentPreviewReader(db)`，Renderer 用 `@plugin/renderer/documentPreview.readDocumentPreview`，都得到 `DocumentPreviewResult`。Markdown 文档的详情（`detail.format === 'workspace-markdown'`）不带图片字节，只带清单 `images`：每项是来源和原始像素尺寸。要显示图片时按显示像素取档（长边 512/1024/2048，取不小于显示像素的最小一档）：Renderer 用 `acquireDocumentPreviewImage({ documentId, projectId, source, maxEdgePx, signal })`，得到页面内地址和 `release`，与 Host 自己的预览共用同一份，用完必须 release；Backend 用 reader 的 `readImage`，得到字节。文档不可读、来源不属于该文档时没有结果。这是 2026-11 的合同变更：此前详情里的 `assets`（每张图的 data URI）已删除。可预览的类型集合经 `listDocumentPreviewTypes` 查询，不能在 UI 硬编码。标出文档类型时用 `readDocumentPreviewTypeIcon(nodeType)`，与文件树同一图标；Host 未安装该能力时返回 null，调用方自行兜底。画布卡片位图走的就是这条路。编辑器可在文档预览贡献声明 `usesManagedDocumentImages` 后，通过同一 reader 按文稿归属读取受管图片的 4096 档或原图。
2. **请 Host 挂载标准预览。** `@plugin/renderer/documentPreview.mountDocumentPreview({ element, documentId, projectId, mode?, widthPx?, signal?, onReady? })` 把与行内引用相同的只读预览挂进插件提供的容器，返回 `Promise<dispose>`。`mode` 默认首屏（`first-screen`）：按内容高度、最高 380，指针或键盘焦点进入后在原地换成全文并在预览内滚动，容器只需限高并裁切、不要自己滚动；`detail` 会加载该类型贡献的 `readonlyPreviewComponent`，目标已删除或不在当前项目时拒绝挂载。Host 在加载前后都核对当前项目；`signal` 可在读取或组件加载途中取消；同一容器再次挂载会替换旧目标，旧 disposer 不会移除后来的目标；`onReady` 在正文呈现完成后回调，可据此撤下占位位图。DOM 和 AbortSignal 不过 IPC，不能借此打开可写 surface 或批量挂载远景组件。

标题、状态、类型图标、紧凑排版与首屏范围由仓内私有 workspace 包 `@linnya/document-preview` 统一定义。仓内官方插件可以把它打进自己的产物，与行内引用保持同一外观（Canvas 即如此）；该包不发布，外部插件走上面第 2 条，或读取 DTO 自己呈现。

### 稳定引用

文档卡片与行内引用把稳定目标 ID 登记进 Core [文档引用](../../../src/domains/document-references/README.md)。`@plugin/backend/documentReferences.replaceDocumentReferences` 必须加入正文当前同步事务；不能自行写 Core 引用表，也不能用路径替换身份。停用/卸载插件保留引用与文本快照。Renderer 用 `@plugin/renderer/documentReferences.readDocumentBacklinks` 按项目和文档读取反向链接（按来源文档分组分页），它不读正文、不打开文档，也不赋予跨项目访问。
