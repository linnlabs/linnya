# Editor Citation

本 feature 管理编辑器正文引用、引用交互和文末参考文献。Conversation、Markdown、Knowledge 与 Web
只通过公开数据合同向它提供来源事实，不依赖这里的组件、store 或内部文件。

## 核心合同

正文引用是 `citationNode` inline atom，不是 text mark。

- `citationId`：当前文档内一次引用 occurrence 的实例 ID；复制粘贴时重建。
- `ref`：Agent/Markdown 边界的 6 位 canonical 短句柄；不能从 `[1]` 反推。
- `sourceId`：稳定来源 ID。Knowledge 使用文档 ID，Web 使用 canonical URL，Manual 使用 UUID。
- `blockId`：Knowledge 的精确块锚点。
- `title/snippet/snippets/authors/date/url/containerTitle`：引用发生时保存的来源快照。
- `[1]`、`[2]` 或 author-date label：只存在于 NodeView 的派生显示，不进入 ProseMirror 文本和持久化身份。

Knowledge 的事实身份是 `sourceId(docId) + blockId`；Web 的事实身份是 HTTP(S) URL。目录路径不是
引用合同的一部分。Workspace 移动文件只改变 tree 的 `parent_id`，不会改变文档 ID，因此移动后仍可用
稳定 ID 跳转，也始终可以从 CitationNode 自带快照查看当时引用的标题和原文。若来源后来被删除，快照仍
可读，但“跳转到当前来源”会明确不可用，不能通过同名文件猜测替代来源。

## 为什么使用 inline atom

旧实现把引用保存成带 `citationMark` 的真实文本，再由 `appendTransaction` 把 `[@ref]` 改写成 `[1]`。
direct-state 文档装载不会天然产生这笔后续事务，因此正文可能暴露原始 token，而参考文献又已经按 mark
派生成功，形成两套不同步的真相。

现在 CitationNode attrs 是唯一持久化真相：

- NodeView 直接从当前文档派生模型显示编号，不改正文；
- 删除、选择和光标跨越使用 ProseMirror 原子节点语义；
- Markdown/HTML 边界投影为 `[@ref]`，因此仍兼容正式 Markdown 引用语法；
- 参考文献块和正文编号读取同一份 derivation；
- direct-state 装载在唯一一次 view update 前发出通用 document-load projection，引用 feature 可先补齐
  `BibliographyBlock`，不会出现等待下一笔用户事务的窗口。

## 正式写入链路

### Editor 面板

Knowledge/Web/Manual adapter 先形成严格 attrs，`CitationPanel` 再创建 CitationNode。Knowledge 缺少
`blockId` 时拒绝创建，Web/Manual 表单规则位于当前 feature 的 functions/adapters，Vue 只负责连接交互。

### AI Markdown 与 Pending Revision

后端先由 Citation domain 接纳 `[@ref]` 对应的来源，再把 `citation_hydration` 交给 Markdown/Revision。
Markdown 新建链路直接生成 CitationNode；Pending Revision 使用结构化 Citation atom 穿过
`TextSpan -> RichDiff -> diffApplier`，最终物化为 CitationNode，并允许同时携带 `revisionMark`。

Markdown 解析统一复用 Citation domain 的浏览器安全公共入口
`@linnya/citation-domain/markdown-reference`：支持单条、聚合和模型转义写法，严格校验 canonical Base58
ref，并跳过 fenced code、inline code 和 code mark。禁止再添加 `\w{6}` 或局部 citation 正则。

### Conversation 复制与另存

复制与另存都只读回答源 Markdown 与当前消息的 dependency snapshot：经
`collectAnswerMarkdownCitationHydration` 收集完整来源快照，保留 Web 的全部作者与刊名、Knowledge 的知识库 ID。
另存把 Markdown 和快照交给宿主建文档，由 `attachCitationNodesToDocJson` 物化为正式 `citationNode`，与节点同一事务落库；
富复制由 `importMarkdownToDocJson` 结合 `hydrateMarkdownInlineProjectionCitations` 物化，再用编辑器的无文档 schema 和块复制渲染把它变成
剪贴板 HTML（`features/document-export` 的 `renderMarkdownClipboardHtml`），公式按源码输出并带节点标记。
两条路都不经过渲染 DOM，所以代码块角标、隐藏复制提示、KaTeX 多重文本和改写过的资源链接标题不会混进结果。
边界文本是 canonical `[@ref]`，不是 Conversation 当时的 `[n]`。

粘贴边界由 `remapPastedCitationIdentities` 只重建 `citationId`，保留 ref、稳定来源锚点和快照，避免复制后
两个 occurrence 共用实例 ID。另存为文档和文件移动不依赖原 Conversation 的生命周期。

Editor 块复制/剪切仍为外部应用输出语义 HTML，但其中的 CitationNode 直接复用生产 schema 的 HTML
序列化，不能先降成 Markdown token 再猜回来源。纯文本剪贴板保留 canonical token；富 HTML 同时携带完整
快照，粘贴处理器不得让纯文本 Markdown 抢占它。字面量 `[@ref]` 不会因此被升级成 CitationNode。

剪贴板业务测试直接复用生产 `BaseBlock` 与 `plainTextMarkdownHandler`。这两个 JS 模块的相邻
`.d.ts` 声明维护其公开类型；修改扩展选项或粘贴输入时须同步声明，不能用测试专用 schema 替代真实链路。

## 派生与状态边界

- `citationDerivation.ts`：纯函数扫描 CitationNode，按 `sourceId` 生成编号和 bibliography entries。
- `citationRenderPlugin.ts`：只保存派生读模型，绝不修改文档正文。
- `CitationFeatureExtension.ts`：维护文末唯一 `BibliographyBlock`；编排 transaction，不承载来源规则。
- `citationUpdateService.ts`：按 `sourceId` 更新同源基础信息，按 `citationId` 更新当前 occurrence 的摘录。
- `useCitationPanelStore.ts`：只持有面板、popover 和 edit panel UI 状态。

能从 ProseMirror 文档计算的编号、条目和来源数量不重复写入 store。

## 目录职责

- `nodes/`：CitationNode schema、HTML/NodeView/粘贴边界装配。
- `functions/`：attrs 读取、可移植文本投影、粘贴实例身份重建等纯规则。
- `render/`：编号与 bibliography 派生读模型。
- `plugins/`：bibliography 扫描和修正动作计算。
- `extension/`：ProseMirror 流程装配与 UI 事件桥接。
- `adapters/`：外部来源 DTO 到 CitationNode attrs 的转换。
- `services/`：文档内引用查询与更新用例。
- `ui/`、`store/`：薄 UI 与 feature 级状态。

## Web/Manual 来源表单

Web/Manual 来源的输入结构、交互控制和视觉规则只属于 Editor Citation：

- `ui/useWebManualCitationForm.ts`：聚焦、来源类型切换、字段同步、重置和 textarea 自动高度；
- `ui/styles/WebManualCitationForm.css`：以 `.web-manual-citation-form` 为根的表单样式，由 App 入口装载；
- `adapters/webCitationAdapter.ts`：输入类型与校验规则。

这套表单不再通过插件 SDK 对外开放。插件将来需要文献引用时，先按实际需求设计新的插件合同，不要 deep
import Editor 文件或复制这份样式。该能力带有 Citation 业务语义，不进入 `@linnya/renderer-ui`。

## 风险与不变量

- 来源移动/重命名：稳定 ID 不变，快照不变；禁止保存或比较目录路径。
- 来源内容变化：默认展示引用发生时的快照。当前来源内容属于另一项显式“重新核验”能力，不能静默覆盖。
- 来源删除：离线快照继续可读；跳转失败必须可观察，不能按标题或路径猜新来源。
- 粘贴：只改变 occurrence `citationId`，不得改变 ref/sourceId/blockId/快照。
- Markdown 往返：只输出 canonical `[@ref]`；手工来源输出显式 manual marker，不伪造 RAG ref。
- 大文档：citation/bibliography 目前在相关文档变更和装载投影时做全文扫描，复杂度为 O(n)。若真实性能
  数据证明成为瓶颈，应做可重建的增量索引，不能新增第二套持久化真相。

Conversation 合同见 [Citation domain](../../../../../../src/domains/citation/README.md#conversation-展示链路)，Agent 文档读取
合同见 [`src/domains/citation/features/document-read/README.md`](../../../../../../src/domains/citation/features/document-read/README.md)。

## 知识库插件与历史证据

新增引用检索只消费 Editor 的 `KnowledgeCitationSearchPort`。App 装配将当前项目冻结后调用
知识库正式 IPC；列表只展示项目显式关联的库，检索由 Backend 在读取前重新校验项目范围。
Editor 保留原有多库并发、去重、排序与部分失败展示，不导入知识库 Renderer store/service。
失败原因直接显示插件按当前语言给出的文字；有库失败且没有任何结果时不再显示“没有匹配结果”，免得把失败读成“检索成功但没找到”。
关闭面板、切换项目或停用插件后，旧请求不得回写结果或选择；停用撤销检索入口，手动/Web 引用仍可用。
当前通用插件 IPC 不提供中途取消协议，界面的 AbortSignal 只取消结果接纳，不代表上游推理已经停止。

已经插入的引用快照与 Conversation 的历史 bundle 属于 Host。历史读取经独立认证 HTTP 路由，
不依赖插件启用状态、知识库当前目录或 Qdrant。历史快照不能作为打开当前原件的授权凭证。
