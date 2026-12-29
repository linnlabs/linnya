# Markdown Domain

Markdown 是 Linnya 永久启用的平台默认文档领域，而不是可安装插件。它拥有 Markdown 文档内部结构与生命周期，但不拥有项目路径树、插件安装态或全局 Asset 账本。

同时，Markdown 也是一种可被其他领域复用的文本格式。Web 页面、Knowledge 内容、会话文件或插件输出可以使用 `text/markdown` 供界面预览，却不因此成为 Markdown 文档实体。通用语法导入/序列化能力可以复用；依赖 `document_versions`、rootBlock identity、pending revisions、Block 卫星表和批注的能力才属于本领域的文档实例。

Markdown document-write 接受标准 `[标题](https://...)` 作为 Web 来源指针：只有 URL 匹配 Host 已接纳的来源快照时才物化为 CitationNode；未匹配的链接继续保持普通 Markdown 链接。CitationNode 仍是持久化真相，正文 `[1]` 编号和文末 bibliography 由现有 Citation 派生统一生成。

## 稳定边界

文档写入从 Citation owner 的完整来源快照构造 hydration。读后写入、重建含引用段落的
pending、接受修订都必须保留已取得的完整作者数组、刊名、日期和 Knowledge `kbId`；
不从 Conversation 的显示标签反推字段。未变块保持原快照，拒绝修订保留原基线。
来源只按既有 resolver 优先级选择一份快照，不把不同读取版本的字段拼成新来源。

已有文档写入先把“当前 Conversation 输入别名”按稳定来源身份回投为“文档持久 ref”。
未变来源使用当前文档整份快照；被 Pending 隐藏的基线来源在恢复原稿时复用原 ref 与快照。
真正新增的来源仍由当前 Conversation resolver 严格接纳，并避让基线、Pending 和本次已占用的 ref。
不得把旧文档 ref 作为全局或跨 Conversation 的 resolver fallback。`edit_file` 的可见精确匹配、
写入 hydration、Pending 预览和接受修订共同使用这份映射；只改变会话显示别名不得制造修订。

引用接纳和别名回投使用同次规范化正文块，代码与批注不参与来源替换。已接纳的标准 Markdown 链接
在写入 Pending 前物化为文档 canonical token，使待确认预览、继续编辑和接受后的来源一致；
未取得的 URL 仍是普通链接。普通 HTML comment 保留待接纳状态，不把 planner 临时批注身份写入文档。

旧版 URL-only Pending 的 `citation_link_hydration` 复用 Pending owner 的严格准入后进入内部写入快照；
继续编辑不因新会话尚未取得它而丢失已存来源。这不会把未知 URL 变成来源，也不增加隐式取证。

- Workspace domain 拥有 `projects`、`workspace_nodes`、路径解析和 VFS 调度。
- Markdown domain 拥有正文版本、Block 卫星数据、修订、批注、normalization 和文档实例的文本/DocumentView 投影。
- Asset domain 拥有 `assets` 及资源归属关系；Markdown Block 只引用 asset identity。
- App Host 汇集各 domain 的 schema provider，共用同一个 `workspace.sqlite`。
- Markdown 通过 Host 的永久内建 provider 接入 Workspace 公共文档合同，与插件文档类型共享调用形态，但不注册为插件，也不进入插件生命周期。

## 当前迁移状态

Schema contribution、正文版本持久化、Block 卫星数据、pending revisions、normalization、DocumentView、富文档 Editor、默认文档结构和 file-style 全文写入已迁入本领域。正文版本现由单一 repository 管理；字符统计、工具修订意图归一化、pending 占位块变换和 accept/reject docJson 变换均为纯领域函数；批注由独立 feature 维护，但持久化事实属于 `rootBlock.attrs.annotations`，不使用 sidecar 表。

Review 专用工具解析 ref 并创建 `confirmed` 批注。Workspace Markdown file write 把普通 HTML comment 解释为新增，把稳定 ID 的 canonical envelope 变化解释为编辑，把保留段落上的 envelope 消失解释为删除。两者共用 annotations 的批注准备逻辑。批注直接进入文档版本，正文按[改动修订设置](#pending-与-editor-提交)处理。

由于 CommonMark 不保留空段落，带批注的空 rootBlock 在文本投影中先输出一个不可见的 `linnya-annotation-anchor:v1 empty-block` HTML comment，normalization 再将它恢复为独立空块，后续批注仍使用统一 Annotation comment；出现在首个正式块之前的 HTML 注释按原顺序绑定到第一个正式块，整篇仅含注释时落到一个空 `baseBlock` rootBlock（损坏或未知版本的 `linnya-annotation` 仍按原规则报错）。重复的 Workspace 块展平/preview 实现已经删除，canonical block projection 位于 domain shared，读取层不再根据异常 pending 猜测或补造块。VFS current text 与结构化 DocumentView 均通过 Markdown provider 读取领域自有版本、pending、图片和 Citation 投影，Workspace 不再查询这些表；document-write 通过 Citation 公开 source resolver 构建 Mark hydration，并通过注入的 Workspace mutation port 刷新节点时间，不读取 ToolContext 或直接写路径层表。Host 的统一 provider resolvers 已让 Markdown 和插件共享读取、Editor、生命周期、已有文件全文写入和缺失路径创建调用形态；Markdown 文件创建先编译、后在同步事务内提交节点与正文。ToolContext 已不再暴露 Markdown store/normalizer，通用工具只能经 Host provider 使用文档实例能力。

`text/markdown` 不是本领域的准入信号。通用预览只需要内容与 MIME；Markdown 文档 provider 则要求已经解析出的 Workspace 节点类型，或仅在缺失路径创建时使用明确的 `.md` / `.markdown` 声明。禁止用内容嗅探、MIME 或渲染能力反推数据库文档身份。

边界由 `scripts/guards/markdown-domain-boundary-guard.ts` 固化：Workspace 不得 deep import 本领域内部实现，五个通用 Workspace 工具不得直接依赖本领域，ToolContext 不得恢复具体 Markdown service。

Markdown 专属 Agent 工具位于 [`tools/`](./tools/README.md)。专属工具可以调用本领域公开 feature，但不会加入 Workspace 五件套；App Host 负责汇集其工具贡献。

DocumentView 的正文、块字符范围与分页游标由同一次投影生成。UI presentation 只使用这些范围和真实块身份，
不重新解析带 XML 与截断提示的 observation；窗口切入块正文或只取得半个 ref 时，以原始文本片段展示。
Citation 窗口只接收实际取得的正文，不包含截断提示。正文中的 ref 样式示例或 XML 标签不能变成新的块边界。

旧路径不会保留 executable 或 import alias。每个阶段必须先切换全部生产调用方和测试，再删除对应实现。

## 持久化 Markdown schema 合同

`features/normalization/schemaLite.ts` 是 `content_json` 可持久化 node、mark 与属性集合的领域事实源。`workspaceMarkdownSchemaContract` 只公开名称和属性清单，供生产 Editor schema 做 conformance 门禁；它不会把后端 ProseMirror `Schema` 实例泄漏给 Renderer。当前 `link` 是正式 mark，属性合同为 `href/title`。

严格校验由 `validateMarkdownDocJson()` 统一提供：它先拒绝未知 node、mark 和属性，再调用 ProseMirror `Node.check()` 校验父子结构与 mark 组合。不能只依赖 `nodeFromJSON()`，因为它会静默丢弃未知属性。

`MarkdownDocumentService.saveNewVersion()` 是正文版本进入 SQLite 前的强制闸门：先执行完整 schema 校验和规范化，再保存规范化后的 JSON；`readMarkdownVfsContent()` 和 `getDocument()` 读回时也重复校验。块历史快照通过 `validateBlockHistoryContentJson()` 使用同一 schema，并要求快照的 `rootBlock.id` 与目标块一致；BlockHistory 的查询路径也会重新校验已存快照。旧格式不做兼容或降级。

编辑器打开时通过 `openEditorSnapshot()` 从同一次 SQLite 只读快照取得正文、版本号和 Pending，先释放读事务再解析。超过 1024 个根块且需完整校验的正文按根分批，在批次之间让出事件循环。当前文档结构是一个或多个独立根块，每批都用原 schema 校验并规范化，根块身份最终按整篇检查。长文每次最多规范化 256 个根块。按原始码元顺序比较规范结果与数据库全文，已匹配的部分直接沿用本次解析的根，不累积第二棵正文与整篇比对字符串。遇到默认属性缺失等不相符的批次，保留规范化结果，该版本不能登记为可直接复用。校验期间发生的新写入不替换本次快照的任何字段。需要同步快照的调用方仍用 `getEditorSnapshot()`。原位保存另见下文，任何写事务内都不可等待。

只有通过完整 schema 校验且规范化后与数据库文本完全一致的正文，才能在同一数据库连接内按 SHA-256 复用校验结果。普通编辑器保存完成后，严格校验且已规范化的入库 JSON 也登记同一摘要。按实际访问顺序最多保留最近八份摘要及其校验事实，不保留正文、节点或视图。摘要一致时复用整篇根身份校验结果。编辑器初次装好正文后只请求转存的讨论，不再次读取正文。完整评论列表仍核对当次读出的完整正文摘要。已校验且确定没有批注的正文不用再解析，仍须读取转存到评论表的讨论。存在正文批注时照常解析并定位，没有待审修订则只建当前正文的位置索引。只有本次运行按现行口径计过的字数才随摘要记录，不能采信旧版本表中的历史字数。内容变化即使版本号没变也要重新验证。DocumentView 与 file-style 写入准备仍经 `getDocument()` 完整校验。

审阅提交的初始正文与待审清单从同一读快照取得，沿用上述正文摘要。整篇接受或拒绝可显式指向已读版本，后端从同一快照读取正式正文，不能同时附带整篇正文或局部决定。有原位输入时复用原位保存的旧块核对和新块规范化，先还原草稿，再应用提议。合并过的提议必须在本次原位变更中提供对应结果，未合并的提议仍检查本地输入冲突。提交完整基线时，只有与已校验正文严格相等才能共用。两条路径在准备前和写事务内都核对版本和每条提议。是否需要新版本按完整文档属性和有序根块比较，沿用 JSON 相等规则。回读刚提交的正文时按实际入库内容的摘要复用既有校验。默认导入器已校验且未声明文档引用绑定的块无需再次走引用还原。工具来源、操作或排版信息本身不构成绑定。显式声明的绑定及自定义导入结果仍走引用校验，图片和引文仍走各自的物化规则。变更的整篇正文统一由版本写入入口校验、检查块身份，失败时正文、待审和引用一起回滚。没有变化时保留已校验的数据库正文。

文档引用通过 `pending-revisions/metadata` 读取提议元数据、绑定声明和引文来源，避免经修订提交服务反向加载文档存储。

超过通用 JSON 节点预算的编辑器快照及整篇修订提交，沿用原有文档入口，由 [Host 传输层](../../app-hosts/linnya/adapters/backend-renderer-requests/README.md) 按根块分片。分片只发生在 App Server 与 Main 之间。版本与 Pending 同属一次快照，正文不跨版本拼接。业务层只接收完整文档，仍按原 schema、预期版本及修订身份校验。

`getDocument()` 读不出时按两类抛 `MarkdownDocumentContentError`：正文不是合法 JSON 为 `unreadable`，能解析但不符合格式为 `invalid_format`。它只影响这一篇，目录与其他文档照常可用；读取 IPC 把它投影成对应的用户消息键，编辑器据此说明原因，不显示成空文档。真实数据库夹具见 `app-hosts/linnya/adapters/document-editor/__tests__/damagedDocumentIsolation.integration.test.ts`。文档节点或正文版本已不存在（包括随项目删除）时抛出 `MarkdownDocumentNotFoundError`，稳定错误码为 `DOCUMENT_NOT_FOUND`；编辑器读取和保存 IPC 原样带出该码，界面据此把保存按已取消收尾。
早期把原文存进 `baseBlock.attrs.rawMarkdownSource` 的占位正文不是合法属性，按旧格式拒绝加载；新建文档始终先编译为结构化 JSON 再提交。

Markdown 导入的同步和异步入口共用一次转换内的块身份分配。根块、普通内容、表格单元格与行内公式共用同一集合，先保留文中图片引用指向的身份，再为新节点分配未占用的短 ID。重复使用同一图片来源时仍由图片写入规划决定出现位置，不能在转换时改掉来源。逐块准备同一批待审替换时，默认导入器也共用一次分配集合，提前保留正文中已存在的节点 ID 和提议中已有的图片身份。只为新生成的节点避开碰撞，不改写既有 ID。集合不跨请求保存，也不在打开旧文档时重排 ID。

逐段导入提议时，仅由字母、数字、空格及明确的中文标点构成且两端没有空白的一行文字直接生成普通段落事件。含缩进、Markdown 分隔符或其他不确定语法时使用原解析器。事件转换、身份分配、引用和图片准入不变。Markdown 导入结果必须经过这份校验。pending 单块和文档级 Accept/Reject 在事务内合并完成后，也必须先校验最终完整 `docJson`，再保存版本并清理 pending；校验失败时正文和 pending 均保持不变。新增可持久化语义时，必须同时更新 schema、序列化/物化能力和生产 Editor conformance fixture，禁止让调用方自行猜测或静默降级。

文档版本的 `char_count`（项目概览总字数与编辑器字数共用）由 `@linnya/markdown-document-core/document-text-units` 的 `countDocumentTextUnits` 统一计算，最终复用 `@app/schemas` 的 `countTextUnitsZhEn`；具体节点口径见 [Markdown document core](../../../packages/markdown-document-core/README.md#文档字数口径)。已存版本的旧 `char_count` 不做迁移，下一次保存时自然更新；这与 VFS 文本回执的 `text_metrics` 字符/汉字投影是不同用途。

## 围栏代码导入与导出

normalization 直接接纳 parser-wasm 的 CodeBlock 事件，不在 TypeScript 重建或猜测围栏。
创建、全文写入规划、pending 接受和 current 投影共用这条语法链。代码内容保留空白和空代码块，
只按 parser 的编辑器文本合同移除一个结构性末尾换行；无语言围栏中的首行也是正文。
导出根据正文选择足够长的反引号围栏；语言含反引号时使用 tilde，以免正文提前闭合。
重新导入 canonical Markdown 必须保持代码正文、语言和相邻块边界，不能在 VFS/read_file 补字修复。
原围栏字符、长度、info string 的附加元数据不持久化，不承诺源文本逐字 round-trip。

公式块使用独立 `$$` delimiter 往返；`latex` 代码围栏仍是代码。流式公式按 Unicode 字符累积，
不能把 UTF-8 字节逐个转换为字符。普通段落行首的字面左方括号使用 HTML entity，避免与 `\[` display math opener 冲突。

## 图片与题注

图片是独立的原子 rootBlock，不能隐式扁平化为段落。Linnya 的块图片 Markdown 方言将 `![题注](来源)`
中的文本映射为 `caption`；CommonMark 原有的 alt 概念仍独立保存在 `alt`，不把文件名自动当作题注。
caption 为单行纯文本，最多 200 字符。无题注图片使用空标签，不渲染空题注。

当前文档图片投影使用 `linnya-image://<imageBlock.id>`，不输出本机路径或 base64。
该引用只在当前文档的基线和 Pending 来源快照内有效；接纳时恢复原始 src、尺寸、对齐、alt 与资产身份。
修改同一图片的题注保持出现位置身份；复制以及删除后重新插入分配新的 imageBlock id，可以复用资产。
rootBlock id、imageBlock id 与 asset id 分别表示修订目标、图片出现位置与图片字节，不得混用。
Pending 必须携带自己的完整图片来源快照，不依赖原块之后仍存在。混排图片、未知图片引用及未接纳来源整体拒绝。
用户把对话回答另存为文档是唯一例外，见[回答另存为文档的图片规则](features/image-content/README.md#回答另存为文档的图片规则)。

新的 Agent 图片只从当前 Conversation 工作目录接纳 PNG、JPEG、WebP，通过 Host 的目录准入和 Asset ingress
转换为文档资产；不接纳任意路径、远程 URL 或任意 SVG。Markdown domain 只消费已接纳图片合同，
不读取文件、不直接管理 Asset 账本。历史版本、块历史和 Pending 中仍可达的资产保持文档归属。

题注在编辑器、只读视图和导出中位于图像下方并居中。图表继续使用 `spec.title/description`，
图片使用 `caption`；不增加编号、交叉引用或第二份图表标题事实。图表 description 保持既有 1000 字符合同。

## 图表块（`linnya-chart`）

`chartBlock` 是原子 rootBlock 内容，唯一必填属性 `spec` 由 `@app/schemas` 的 `MarkdownChartSpecSchema` 校验（形状严格、字段间规则一并检查）。
持久化形态就是围栏：语言**恰好**为 `linnya-chart`，正文为一个 JSON 对象；`chart`、`echarts`、`json` 等其他语言始终是普通代码，不嗅探 JSON 形状。

- **统一准入**：导入、Agent 写入、粘贴、流式完整事件与内部富粘贴都调用同一个准入函数（`admitMarkdownChartFenceBody`）。围栏无效时当前原子写入整体不提交，
  错误码 `MARKDOWN_CHART_SPEC_INVALID`，诊断含图表序号、块位置、字段路径，JSON 语法错误另带行列；不会先提交其他块再留下损坏图表。
- **保留语言不落地**：`codeBlock.language` 的保存闸门拒绝 `linnya-chart`；人类在编辑器里粘贴无效围栏时由用户显式选择“作为普通代码插入”，以 `json` 保存。
- **canonical 投影**：`serializeMarkdownChartSpec` 固定键序、两空格缩进、每个系列一行、省略默认值、颜色大写、`-0` 归零；围栏 delimiter 总比正文中的反引号序列更长。
  首次合法输入可被规范化，此后 `canonical Markdown → doc → canonical Markdown` 字节稳定；只改变键序或空白不制造 Pending。
- **外观字段**：规格只有可选的 `palette`（色系，默认 `verdant`，canonical 形态省略）；图表的样式是 Renderer 的统一外观，不进入规格，也不是 Agent 可选项。
- **Pending**：接受图表 Pending 时按同一导入链重新准入 `newMarkdown`；图表是原子块，没有行内 diff。
- **准入上限**：series ≤ 20、categories ≤ 1000、数据点 ≤ 5000、canonical JSON ≤ 128 KiB。发布后不得直接收紧，已存合法文档必须始终可读回。
- **字符计量**：Markdown 字符数包含图表 JSON，与代码块一致。

Agent 的写法、字段表和示例只在内置 Skill `linnya-markdown` 的 `references/chart.md`；测试用真实准入与解析器防止它与合同漂移。

## 行内强调与引用投影

Markdown 行内样式的嵌套栈到片段集合投影由 [parser-wasm](../../../packages/parser-wasm/README.md#行内样式合同)
拥有。合法的同型嵌套样式在导入源头合并，normalization、Workspace 工具和存储校验不另设去重或容错旁路。

AI 修改正文不会授予颜色创作能力。未改文字上的用户颜色、高亮由
[edit-preservation](features/edit-preservation/README.md) 在 Pending 预览与接受时统一保留；
新增或替换的字素使用默认呈现，不从相邻文字推断强调。字号仍由内容角色决定，题注默认比正文小一级。

编辑器导出与后端 JSON 写出通过 [editing](./editing.ts) 公开的 [连续范围写出](./shared/functions/renderMarkdownInlineSegments.ts) 共用语法排序、链接目标与代码围栏。强调覆盖整个链接及邻文时包住链接，等长时链接在外，行内代码始终在最内层。只有完整范围两端的空白移到分隔符外。转义、代码围栏与相邻内容确定后，由 [Foundation](../../../packages/foundation/README.md#已有能力) 判断星号或双波浪线能否配对；不能配对时才用成对无属性的 `strong`、`em`、`del`，不插入空格或零宽字符。要在正文展示这些标签的字面写法时使用行内代码或转义。

current Markdown 投影按连续 mark 范围输出强调，Citation atom 与相邻文本共同参与范围计算。
来源 projector 只返回 atom 的 canonical 正文 token，不吞掉其 marks；范围内的空白与范围外空白分别保留，
避免 `**正文 [@ref]**` 在接受 pending 后退化成 `**正文 **[@ref]`。
验收覆盖创建、待接受预览、接受、正式读回与再导入后的语义一致性；不以 Markdown 字符串不同直接认定
数据库正文损坏，也不能把不同字符串但相同结构的写入算作一次有效修订。

## 文本投影与精确编辑

普通括号、句中井号/大于号、词内下划线不再无条件加反斜杠；字面强调、链接、
行首结构和代码仍按实际 Markdown 语义保护。无序与有序列表项开头的 `[ ]`、`[x]`、`[X]`（后接空白）在前后端序列化器中均原样写出不加反斜杠，普通段落里的 `[ ]` 仍按既有规则转义。行内代码使用足够长的 delimiter，
不在 code span 内插入会成为正文的反斜杠。新导入列表的编号和 marker 来自 parser
`attrs.start/marker`（有序起始号含 0），表格列对齐进入已有 cell `align`；旧 JSON 未保存的样式不能恢复。

前后端通过 [editing](./editing.ts) 共用[列表标记与缩进](./shared/functions/markdownListLayout.ts)。全文按可见根块顺序保留父项，子项对齐父项内容起始列，累计每层实际标记宽度。无序和任务项占两列，编号项包括所有数字、句点或右括号及一个空格。所属块明确的批注也对齐该项的内容列，避免提前结束列表。独立段落和代码块结束这段列表，不从前文推断其归属。没有父项时，独立导出的嵌套项保留每级两格。跳级时文档内部层级不变，写出只对齐最近的实际父项，再导入以 Markdown 能表达的嵌套层级为准。

全文写入按目标块下标把 `listLevel` 随间隔存入 Pending，预览和接受优先使用全文确认的层级。旧提议没有该字段时沿用[独立块解析](../../../packages/parser-wasm/README.md#列表与表格来源属性)，不迁移或回写。VFS、DocumentView 与部分审阅后剩余的列表提议共用[可见块投影](./features/pending-revisions/functions/markdownPreviewBlocks.ts)，先合并插入、修改、删除，再计算各项缩进。块对齐比较自身层级和带标记的正文，随后按位置比较间隔。原样写回当前稿会保留已有提议，即使规范化后它与基线同文。父项改号引起的列宽变化不生成子项修订。

相邻列表项的间隔由 parser 的 `attrs.separatorBefore`（`tight/loose`）进入正式 JSON。
块投影、VFS、DocumentView、Editor 导出使用这一事实，非列表块之间仍保留段落分隔。
全文写入按目标块索引携带 `listSeparatorBefore` 到 Pending metadata，不以 Markdown 字符串作 key；
只有空行变化也会形成可接受/拒绝的修订。Preview 和 Accept 使用同一值，单块旧提议没有该属性时
保留旧列表的已知间隔。旧 JSON 的空属性继续按松散列表导出，不从文字猜测原始版式。
这保留现有扁平列表模型中相邻项与嵌套项的间隔，不声称支持任意多段落列表容器或逐字排版还原。

`edit_file` 仍先做 exact replacement。仅 exact miss 时，Markdown provider 可以定位一个
唯一的 ASCII 标点转义等价范围，并用真实导入器对比“当前全文”和“换成请求旧拼写的全文”
的节点、marks 与属性语义。只有完全等价才接纳。空白、列表符号、编号与 Citation token
不做猜测，code 内字面反斜杠不等价，多个候选即拒绝（包括 `replace_all=true`）。
通用 Workspace 工具只调用可选 provider 能力；插件未声明时维持严格 exact。
读取快照的提交冲突检查保持不变，候选匹配期间发生的编辑仍会阻止提交。

## Pending 与 Editor 提交

「设置 → 对话 → 改动修订」跟随应用 profile。Host 在每次写入已有 Markdown 时读取模式，设置变更本身不处理文档。新建文件直接保存首版。CLI 与内置 Agent 的 `write_file`、`edit_file` 共用这个入口。

- 默认由用户确认：保存正文提议，插入时一并保存空占位块。工具报告提交后实际待审总数。
- 打开「自动接受所有 AI 的改动」后，按 Agent 看到的全文对齐块，将本次改动和本篇此前未处理的 AI 提议合并。每块采用最终意图，改回基线会撤销该提议。保留其他来源的提议。每块只能有一条提议，若写入会覆盖或删除其他来源的提议，整次拒绝。

`document-write` 的 `planMarkdownRevisionBatch` 统一分配块身份和处理撤销。自动模式经 `prepareMarkdownRevisionBatch` 复用手动接受的单块导入、引用与图片恢复、排版保留和合并规则。新增占位和提议只在内存中构造。所有异步准备完成后，在 SQLite 写事务内复核来源快照与引用绑定，调用 `commitEditorRevisionBatch` 一次提交最终正文、批注和修订差集。回执、行动账本与文档同事务，任一步失败全部回滚。自动接受只产生一个可恢复的正式版本，提交后只发布一次带版本号的 `version` 事件。

编辑器普通保存与当前版本的规范化完整 JSON 相同时沿用原版本，不推进时间，不发布版本事件，也不改动待审修订。文件工具以正文提议、撤销与批注的实际变化决定回执，已有待审数量不能代表这一次有修改。

正文 Pending 接受时保留目标基线 rootBlock 已接纳的批注；正文导入器默认补出的空 annotations
不得覆盖 Annotation 用例的事实。文件工具把批注合入同一份待提交正文。直接写入时新段落可同时携带批注，待审时新增段落要等接受后才能添加批注。

段落被删除时，它的批注不单独删除，而是留在原 rootBlock 上随段落等待决定：拒绝后两者原样保留，接受后批注从正文转存，在评论列表里显示为“内容已删除”，见[正文里的评论](#正文里的评论)。
待确认期间当前稿不含该段及其批注，继续写入时缺少它们不会被当成删除批注；把该段写回或换成新内容，批注仍归原块。
待确认修改或新增的段落，正文取自提议，批注取自原 rootBlock。[可见块投影](./features/pending-revisions/functions/markdownPreviewBlocks.ts)
在替换正文后接回批注，`read_file`、`edit_file`、搜索、DocumentView 与字符计量都读这一份；正文清空但仍有批注时用空段落锚点承载。
因此 Agent 能看到、保留或新增待审段落上的批注，编辑与删除按下面的规则处理。提议本身不保存批注，接受后不会出现第二份。

文件写入能改哪些批注，按[评论的统一规则](../comments/README.md#谁能做什么)判断，换算只在 [`admitWrittenAnnotationChanges`](./features/annotations/functions/admitWrittenAnnotationChanges.ts) 一处：
自己写的可以改；自己开头且没有别人回复的可以删；其余的漏写不算删除、改动不保存，只收下追加的回复。是否解决、作者、来源、时间和原文定位一律以文档为准。
写入不因此报错；被保留的批注不算本次变化，回执另写条数、原因和该怎样转述，避免 Agent 向用户说批注已删。
批注和回复的作者由写入者决定：编辑器里写的是用户；文件工具和 `linnya comments` 共用同一份运行登记判断，写入时不采信注释里自称的作者与来源，新建文档时也一样。登记里有外部发件人时记外部调用方（名称是调用方自报的，没报为空）；有运行记录时记到根 Agent 名下（带 Agent 编号与名称，子任务算发起它的 Agent）；没有运行编号或查不到运行记录时按没报名字的外部调用方处理。同一身份的评论才能经文件写入修改或删除，外部调用方没报名字时认不出是谁，不能改也不能删。

段落还在而批注从全文里去掉了，才是删除批注。`write_file` 整篇重写时，正文已经换掉的段落一条批注都没写出，按重写漏带处理，批注留在那一段；写出了其余批注只少一条，或正文没动、只少了批注，仍是删除。

撤掉尚未接受的新增段落或在自动接受模式下删除段落时，没有可拒绝的提议，段落当场移除，它的批注同样转存成“内容已删除”的评论，不计入回执的“已删除”。

文本写入保留 rootBlock 的 textColor/backgroundColor。同类型内容块只继承已知的
textColor/backgroundColor/textAlign 呈现属性，不复制与新块类型无关的业务属性。行内颜色仍由 Editor 管理，
本轮不增加颜色或字体的 Markdown 方言。

段落对齐分三步：先匹配没有改动的段落；再在剩下的空隙里按[批注编号](./features/document-write/functions/alignMarkdownBlocks.ts)配对，带着已知编号的就是原来持有它的那一段；其余在各自的空隙里配对。
文字相同的几段也用编号区分。一段同时带着几段的批注时编号不参与配对。
空隙两侧段落数相同时按位置逐段对应。段落数不同时仍配出较少一侧的全部段落并保持先后顺序，由[文字相似度](./features/document-write/functions/pairBlocksBySimilarity.ts)的总和决定哪几段是新增或删除，打平取位置最靠前的配法。
相似度取相邻两字的重合比例，不看批注注释与列表标记。这样“前面加一段并改这一段”显示为一处新增加一处小改，被删段落的批注也不会转到相邻的改写段落上。
配对只影响怎样呈现、批注与块身份归谁，写入后的正文不受影响。同一空隙里既有新增又有删除时，仍会有不相干的两段被配成改写。
批注不能换段落：注释挪到另一段，或段落已删除、合并而注释还留着时，整次写入失败，错误说明批注原来属于哪一段、应放回还是一起删除。
按编号认定不比较改写前后的文字；两段都改写且注释跟到后一段时，后一段记为原段落的修改，前一段记为新增。

每个 `(documentId, rootBlockId)` 最多一条 Pending。已有提议继续编辑时保持 ID 并递增 `revision`；工具把内容改回基线时撤销该提议，新增后删除会同时移除占位块。File-style 写入先对齐未变段落再规划差异，文首插入不改变后面旧块的身份；批注也跟随对齐后的身份。

新增 Pending 的占位 rootBlock 与内部内容块都必须使用 Editor 接受的身份。写入编排为内部块调用既有 `generateEditorBlockId`，纯结构变换接收已分配 ID；不能用 root ID 拼接 `-inner`。否则 Citation 在冷加载时补全参考文献会触发 Editor 身份规范化，使未被用户编辑的占位块也与已存基线不同。Accept 保持严格的同块冲突检查，不忽略 ID 差异。本规则只约束新建占位块，不静默迁移既有异常 ID；旧文档应经正式保存入口同步基线后再处理修订。

`pending-revisions` 拥有共享 DTO 的投影及统一 Editor 提交用例。Renderer 提交正文基线、正文版本与整份 Pending ID/revision 清单；后台在 Markdown 解析之前和事务内分别校验，随后原子保存正文、更新或清除 Pending，返回新快照。通用 PM schema 支持修订显示，但提交基线额外禁止 revisionMark，避免投影视图回流为数据库正文。保存、块决策、全部决策和行内部分决策共享这条入口；旧的无版本 apply IPC 已删除。已经在外层写事务里的 Host 用例（如抽成新笔记要在一个事务里改多篇正文）用同步的 `commitEditorBaseline`，校验与写入规则相同，不再自开事务。

部分接受新增或在新增占位块保存本地输入后，该块已拥有正文，剩余意图转为 update；拒绝 insert 只删除空占位，保留用户已写入的正文。部分拒绝删除后，非空剩余提议也不能继续解释成整块 delete。提议更新不生成第二条 Pending。单块提议必须解析为恰好一个 rootBlock，不能截断多块内容后继续提交。

`pending-revisions/importPendingMarkdownRootBlock` 是写入与接受共用的单块导入准入：file-style 写入逐条检查最终
`newMarkdown`，任何多块或导入失败在正文、占位、批注和 Pending 写入前终止整次请求，错误返回工具。
异步准入完成后在写事务内再次比较完整来源版本，防止期间的 Editor 保存被旧规划覆盖。
行内部分决策的剩余提议与开发期批量种子也经过此入口；同步存储层只负责事务和持久化，不另建解析器。
各生产块类型的单块序列化往返门禁见 `features/normalization/__tests__/markdownProjectionRoundTrip.test.ts`。

CLI Agent 与内置 Agent 的已有 Markdown 文档写入均走同一 file-write provider。工具输出的待确认块数来自提交后的数据库清单，不使用本次操作条数。仅撤销提议也发布 Workspace mutation，Renderer 通过文档会话重读完整快照。

写入回执分别表达本次实际变化与当前待确认总数。请求文本不同但规范化后等价时，
根据本次正文 edits、撤销和批注变更共同报告“本次规范化后正文和评论无变化”；
已有 pending 不得遮住该事实，撤销提议或仅修改批注也不得误报无变化。只漏写或改动无权删改的批注时没有任何内容写入，按无变化报告并附上保留说明。

直接写入的回执报告「已直接写入正文」。即使预览全文相同，接受旧提议或撤回提议也算一次改动。正文、批注和修订都未变时，回执报告无变化，不新增版本、行动记录或事件。

新建及 file-style 写入成功回执仅在存在引用来源时报告提交后的全文可解析来源数；零引用时省略该信息，保留普通保存回执。统计复用 Citation
admission 的完整 current 投影（包含 pending），按该投影的来源身份去重，不数输入中的标记次数，
不受 `read_file` 窗口或摘录预算影响。普通链接和代码示例不会变成引用来源；合法的零引用文档照常成功。
这是模型可见的中性状态，不证明来源已核验、关键主张均有支持或研究报告已合格。
回执与本次提交绑定；后续 Editor 接受/拒绝修订不会追溯修改历史回执。通用工具参数和插件写入合同不变。

文本计量复用同一提交后 current 块投影，按普通 VFS 文本语义累计字符和汉字（包含 pending、批注、
Markdown 标记与正文引用 token）。字符按 Unicode code point、汉字按 `Script=Han`，不读取数据库
旧 `char_count`，不统计来源附录，也不为计量重新构造整篇正文。Host 通过窄 provider 结果投影到
`write_file/edit_file` 的可选 `text_metrics`；保存请求的原始长度不能替代实际规范化结果。

`edit_file` 的原始读取快照通过 `expectedCurrentText` 进入 document-write；解析完成后按与 VFS 相同的
Citation-aware current 投影比较（包括正文、pending 和批注）。完整 docJson、正文版本和 Pending
metadata/revision 同时形成 `expectedSourceKey`，防止正文没变但来源已被并发替换。
不一致时返回 `MARKDOWN_FILE_WRITE_CONFLICT` 并要求重读。比较与事务之间不得增加异步等待。
失败不提交本次修订或成功回执；`write_file` 可以覆盖调用开始时的全文，但同样校验异步准备期间的来源版本。

批注记着被评论的原文和前后文，全文里会多出一份同样的字。`locateMarkdownAnnotationComments` 按解析结果给出规范批注的范围，
`edit_file` 靠它先认正文；代码块、HTML 块里照抄的注释不是批注，仍算正文。规则见
[文件写入](../../features/workspace/document-file-write/README.md)。

对应 Renderer 生命周期与草稿规则见 [文档会话](../../../apps/renderer/domains/editor/features/document-session/README.md)。Schema v64 为既有 Pending 补充初始 revision，保留其身份和内容；迁移不清理或重建用户文档。

## 正文里的评论

[评论](../comments/README.md)的读写操作对 Markdown 用[正文存放处](./features/document-comments/orchestration/createMarkdownCommentStore.ts)：一条批注就是一条讨论，`part` 是根块编号。谁能做什么由评论领域判断，这里只管存取。

- 正文里的写入只经 `annotations` 的 `commitMarkdownAnnotationChanges`，一次操作一个正文版本，沿用正文更新事件，不另发评论事件，也不记行动账本。待审修订不动。
- 作者与来源的换算只有 `@app/schemas` 的 `readMarkdownAnnotationAuthor` / `writeMarkdownAnnotationAuthor` 一份。没有 `meta` 的旧回复按名字认。
- 有待审修订时，选中的原文先按现在的正文找，再按接受以后的样子找，任一处完整就算还在。两份文字界面上都看得见，用户和 Agent 各按哪一份选的都有可能。
- 找原文先按给的字原样找；找不到时再把它当作 Markdown 解析，解析结果恰好是一个根块且文字与原来不同，就按那份文字再找一次。Agent 从 `read_file` 和审阅材料里看到的是 Markdown 源文，现在的正文与接受修订后的正文都按这个顺序；原样能找到或出现多次时不再解析。
- 批注没有另存摘录。整段批注的摘录取这一段现在开头的文字，待确认新增的段落取将要写入的文字，因此整段批注始终对得上。
- 段落没了，评论转存到评论领域的表里；段落回来再取回。所有正文写入都经过 `MarkdownDocumentService.saveNewVersionInternal`，只在那里调用 [`settleMarkdownComments`](./features/document-comments/orchestration/settleMarkdownComments.ts)，规则见[评论](../comments/README.md#存在哪里)。取回会让存下的正文比传入的多，所以保存的返回值一律用存下的那一份。
- 上一版有没有批注在 SQLite 里查，没有就不读取、不解析上一版正文。
- 删除是真的从正文里去掉：批注随文件导出、由 Agent 按文件读写，留着“已删除”的会露出来。撤回由打开着文档的编辑器完成，见 [Annotation](../../../apps/renderer/domains/editor/features/Annotation/README.md)；后端的撤回返回 `comment_not_found`，转存的评论除外。
- 复制文档不带批注，见 `removeMarkdownAnnotations`。

## 整篇历史恢复

[历史能力](./features/document-history/orchestration/createMarkdownDocumentHistoryCapability.ts) 只接纳本篇仍保留的已提交版本。新版本保存旧版的完整结构化正文，批注用现在的（评论不是内容的一部分，不带回旧版里的），复用 `updateDocument` 的身份、图片归属、引用与块清理。当前版已变或仍有待审修订时返回 `version_conflict`，用户应先审阅，再查询历史。恢复不会自动接受、拒绝或平移提议。自动接受后可恢复写入前的正式版本，历史不重建当时的待审清单。

`markdown_version_restores` 由 schema provider 创建，只有恢复版本有记录。来源身份和原提交时间随新版本及操作记录在同一事务提交，仅新版本作为级联外键。来源即使被本次保留计划清理，后续 `history` 和 `diff` 仍返回 `revisionKind=restore` 和 `restoredFrom`。普通保存不继承来源，已完成的恢复发布版本更新事件。

## 数据模型

Markdown schema 当前包括：

- `document_versions`
- `audio_blocks` 及转录、笔记、摘要表（休眠 AudioBlock 的参考持久化链；当前不属于生产 Markdown schema）
- `code_blocks`
- `image_blocks`
- `latex_blocks`
- `table_blocks`
- `markdown_block_versions`
- `markdown_block_pending_revisions`

这些表通过 `workspace_nodes.id` 获得项目文档身份。外键依赖不代表 Markdown 可以调用 Workspace 内部实现；跨领域业务动作必须通过公共合同、port 或 app-level orchestration 完成。

Pending 与块历史按 `target_block_id` 挂在 rootBlock 上。`updateDocument` 保存正文时，在同一事务内删除指向已不存在块的这两类卫星行。
App Server 启动维护只复查仍挂有卫星行的文档（`MarkdownOrphanBlockDataCleaner.listDocumentsWithBlockSatelliteData`），
不读取其余正文，并在每篇之间让出事件循环，避免维护期间阻塞 HTTP 与 CLI 握手；只在实际删除或读取失败时逐篇记录日志。
读取失败的旧格式文档单篇记为失败，其卫星数据保持不动。

AudioBlock 已从生产 Renderer/backend schema、创建入口和 Editor 运行时依赖中撤下，但实现源码与专属表暂时保留，供未来独立 Audio domain 设计时研究。保留代码不等于继续支持 `audioBlock` 文档：含该节点的旧 doc JSON 会按严格 schema 拒绝加载，不做兼容或降级。

图片事实与跨领域归属端口见 [image-content](features/image-content/README.md)；资产接管由 Host 编排，不将会话文件读取或资产账本引入 Markdown domain。

## 抽成新笔记

[block-extraction](features/block-extraction/README.md) 给出抽哪些块、怎么拆成新笔记与原文、别处指向被抽走部分的引用怎么改指；范围与小节引用相同。建文档、事务与广播由 Host 用例编排，本域不读 Workspace 表。

## 用户只读预览

[document-preview](features/document-preview/README.md) 直接读取正式正文与已存 Pending，输出保留图表、图片、样式和引用身份的 canonical JSON；它与修订接受复用同一无写入准备/应用规则。Agent Markdown 投影不再作为用户预览的数据源。资源读取与项目可见身份由 Host 注入窄 port，Markdown 不跨域查询资产或 Workspace 表。

## HTML 原文块

正式文档以 `rootBlock → htmlBlock` 保存独立 HTML 块。子块沿用 `id`、`blockType=html`，必填字符串 `source` 是唯一正文。Rust 负责分块，前后端直接写出原文。块内缩进、换行与行尾空白计入字符数、块范围和精确编辑。相邻块间隔和文件末尾仍按 Markdown 规范化，原有段落不迁移。旧客户端不识别新节点，读写端需同步升级。

Agent 文件接口不变。引用、链接、图片、批注不扫描 HTML 源码；块外批注仍以空行分隔。Citation 接纳从正文投影中排除 HTML，窗口别名回投使用原始范围，避免重写同文的代码示例或从源码中段起读的窗口。Pending 以整个块增删改，接受时走正常单块准入，拒绝不改基线。净化结果只用于显示，不进入正文和历史。业务回归见 `features/document-write/__tests__/pendingWrite.integration.test.js`。

全文写入按目标下标把 `blockType=html` 带入 Pending 元数据，原文只放在 `new_markdown`。深层列表的续行可能有四列以上缩进。脱离上下文在顶层重分块会把它解释为代码，因此预览和接受重放全文已接纳的块事件，仍走原有节点物化与 schema 校验。

### 原位编辑的提交

长文原位编辑通过原修订提交入口提交一批根块，位置严格递增且不重复。任意一处不匹配都不能部分保存。后端从同一次只读快照确认版本与空 Pending，按位置和旧块原文核对后准备替换。长文在结束读事务后、写事务前让出事件循环。同步写事务重新核对最新版本 ID、版本号、完整原文和空 Pending，不能仅凭版本号覆盖准备期间的改动。Host 在记录变更前还要核对文档是否仍属于原项目，避免把跨项目转移后的写入记到旧项目。过期时不写入，由会话读取最新快照合并。正式文法为相互独立的 rootBlock 序列，旧正文由存储层从当前版本严格读取，所有新块用同一文档 schema 一起校验并规范化。只允许原位置同身份替换，未变块沿用已验证结果。原位替换不改变根身份序列，沿用整篇唯一性结论。事务重验通过后，根块没有减少，无需再读取上一版查找被删段落的评论；取回评论和与正文同步仍在同一事务完成。已有当前口径的总字数时，按替换前后完整根块的差额更新，样式拆分的英文词仍一起统计。整篇仍检查修订标记、可重开容量、图片与引用，复用编辑器保存的版本、投影、清理及变更事务。若将来文法引入相邻块约束，需要同步调整这条路径。有变更时只产生一个版本和一次更新通知。回执按请求顺序带回规范化后的根块、版本及本次变更编号。保存错误直接交回调用方。

Host 在写事务提交前检查最终正文、实际版本号和剩余 Pending 能否通过下次编辑器读取的结构与字节预算。整篇修订还要能回传完整结果。分片时计入版本头和所有页，原位保存复用规范正文 JSON 按 UTF-8 快照计量。编辑器整篇保存、原位保存、修订决策及文件工具新建和更新任一检查失败，均撤销本次写入，不发布变更。整篇和原位修订异步准备阶段都接收请求取消信号。同步事务一旦开始，提交或回滚均由事务负责，响应传输中断不会撤销已提交的版本。
