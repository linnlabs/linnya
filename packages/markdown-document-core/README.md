# Markdown document core

本包拥有标准 doc/paragraph 与正式 Workspace rootBlock Markdown 正文的纯 schema、转换和只读 DOM 投影，供 Host Editor、插件 Renderer 与后台渲染 Worker 共用。无 Vue、Pinia、Node 内置模块或 Host 状态；模块导入和 Markdown 转换不访问全局 document。

`createMarkdownDocumentExtensions` 提供一份 Tiptap 内容定义，Renderer 可以传同名 NodeView 扩展替换表现；未知 JSON 节点、mark、attrs 由 `assertMarkdownDocument` 拒绝。严格校验按当前递归深度记录下标，仅在报错时生成完整节点和标记路径。Workspace 根块的批注允许空数组，空数组不必构造解析副本，其他值仍交给正式批注 schema。`parseMarkdownDocument` / `serializeMarkdownDocument` 使用相同 schema 和 Markdown handlers。

每个编辑器各调用一次 `createMarkdownDocumentExtensions`，不要让多个编辑器复用同一份扩展数组。返回的 Markdown 扩展带着这个编辑器自己的 marked 实例（`createIsolatedMarked`），本包模块级的转换也用自己的一份。原因：`@tiptap/markdown` 默认把每个编辑器的分词函数登记到全局 marked 单例上，并且从不注销，销毁的编辑器连同它所在的界面（例如关掉的画布）都回收不了，全局分词表也越来越长。上游问题与修复见 ueberdosis/tiptap#8316、#8772、PR #8317；上游合并后，扩展选项可以直接接受 `new Marked()`，届时删掉这层包装。`createMarkdownDocumentFragment` 只使用调用方给出的 Document，生成的内容应放入 `.markdown-document-content`，并加载公开 `style.css`。

`@linnya/markdown-document-core/marked` 仅导出 `createIsolatedMarked`。需要按 Markdown 语义遍历引用而无需编辑器的后端入口可直接使用它，避免把示例代码当成真实链接。地址归属、读取权限和版本由调用方负责。

独立实例使用 [marked-cjk-friendly](https://github.com/tats-u/markdown-cjk-friendly)，让中文标点、代码和链接紧邻汉字时的星号强调与双波浪删除线正常闭合。下划线仍按原生规则处理，单波浪下标仍优先由自定义分词器处理。与其他解析入口共用[文字及样式范围用例](../parser-wasm/fixtures/cjk-emphasis.json)，变体选择符与前面的基字一起判定闭合条件。

此包不拥有文档 ID/路径解析、引用权限、保存、修订、图片接管或模型调用。HTML 块默认显示源文，不执行嵌入内容；Host 如需 HTML 预览，应在自己的 NodeView 使用既有净化器。

`assertMarkdownDocument` 返回已通过 `Node.check()` 的 Node，可接收诊断 owner 名；不修改传入 JSON 或 Editor state。Editor 与存储层共用 node/mark/attrs 的严格规则。

`./validation` 是纯 JSON/schema 校验子路径，只有类型依赖；只需校验的存储消费者使用此入口，避免初始化正文扩展、Markdown parser 或公式 renderer。CSS 明确列为 package side effects，其余模块允许正常裁剪。

运行本包 typecheck 及 Node/DOM 业务测试；正文定义变更必须同时验证交互编辑和 Worker 投影，不能复制出另一套渲染 schema。

## 正式正文与可逆投影

节点沿用官方 `inlineMath` / `blockMath`，公式属性为 `latex`。行内样式包括 underline、highlight、textStyle（仅 color）、subscript、superscript；不开放字体或字号属性。JSON 准入同时检查未知属性、公式/颜色值类型与 ProseMirror 内容结构。

粗体、斜体、删除线与其他行内样式一样，等相邻内容、代码和链接展开后再决定分隔符。交叉选区从内向外闭合，仍延续的样式在下一段重开。读取与写出共用 [Foundation 的 Markdown 邻接判断](../foundation/README.md#已有能力)。优先写星号和双波浪线，只有符号无法配对时才使用成对行内标签 `strong`、`em`、`del`，不改动正文字符。

Markdown 使用 `++下划线++`、`==高亮==`、`~下标~`、`^上标^`、`$行内公式$` 与独立 `$$` 公式块。颜色使用官方 shortcode 形式 `[textStyle color="%23C00"]正文[/textStyle]` / `[highlight color="yellow"]正文[/highlight]`，属性值按 URI 编码转义；没有颜色的 highlight 仍优先输出 `==正文==`。这些 handlers 不经过 HTML/DOMParser，因此 Node 与 Renderer 解析一致。块公式 `$$` 仅在行首触发，行内公式与自定义标记（`++`、`==`、`~`、`^`）的读取与写出在 `portableInlineSyntax` 中共用同一份边界函数：读取侧拒绝紧邻敏感字符、首尾空白、内部冲突分隔符与未闭合反引号，避免把行内 `` `$$` ``、`C++`、`===`、`$merge/$patch` 或 semver `^12.0.0` 误拆成公式/样式；写出侧在段落、标题、表格单元格、列表项与任务项共享同一路径，短写法满足边界时继续输出短写法，不满足时仅回退到已有显式形态（`[inlineMath latex="…"]`、`[highlight]…[/highlight]`、`<u>`、`<sup>`、`<sub>`），保证编辑器创建出的任意格式往返不丢失且普通文档不退化。公式里的 `\$` 保留为 TeX 转义，不误当结束符。

列表、代码块与图片拆块各自按职责分文件维护：
- **列表（`portableLists`）**：禁用上游 `OrderedList` 与 `TaskList` 会丢失嵌套代码块和累加缩进的自定义行扫描分词器，统一回落到 marked 标准 CommonMark/GFM `list` 分词（Markdown 有序列表采用标准十进制编号，HTML 粘贴 `<ol type>` 不受影响）；无序与任务项混排按连续段拆分；列表项与任务项共用按标记列宽对齐的写出规则，空行不写尾随空格，并在段落、HTML 块、水平线、表格、块公式、非 `1` 起始有序列表（CommonMark §5.2 仅允许 `1.` 打断段落）及引用块收口等边界补空行，确保多次读写稳定。
- **代码块与行内代码（`portableCode`）**：`codeBlock` 接受 CommonMark 允许的 0～3 格缩进围栏代码块与 4 格缩进代码块（包括宿主替换同名高亮 NodeView 后的扩展）；代码块与含反引号的行内代码写出时自动选用长于正文中最大连续反引号串的围栏，防止嵌套 Markdown 示例或 `` `` `code` `` `` 损坏。
- **图片拆块与行内 HTML（`portableImageBlocks`）**：由于 `image` 在本包 schema 中为块级节点，段落、标题、列表项（无序与有序）、任务项、引用及表格单元格共用 `splitInlineTokensIntoBlocks` 纯 token 拆块规则，将图文同段、标题/列表/任务项夹图与行内 HTML `<img>`/`<a>…</a>`/成对内联标签及含图 `<picture>` 统一转为标准节点（标题保留原级别并将多行 Setext 软换行收成空格，列表/任务项首块非段落时补前置空段并于写出时折回标记行），外层链接经图片的可选 `linkHref`/`linkTitle` 属性无损往返为 `[![…](…)](…)`。
- **表格与 HTML 块（`portableTable`、`htmlBlock`）**：便携表格统一转义单元格内竖线、在纯 token 层先做行内 HTML 预处理再按 `<br>` 拆段，并去掉表格与 `fileHtmlBlock` 首尾多余换行，确保相邻表格/HTML 块及 Node 与 Renderer 两端往返一致。普通 Markdown 强调、链接规则继续复用官方扩展，同类强调嵌套只保留一层。表格单元格里 Markdown 能完整表达的块只有 `paragraph` 和 `image`，这条唯一规则由 `portableTableCell` 定义（`PORTABLE_MARKDOWN_TABLE_CELL_BLOCK_TYPES`、`isPortableMarkdownTableCellBlock`）并从包入口公开，前端与插件共用它判断单元格是否需要保留原结构。

交互公式与只读 DOM 使用同一 KaTeX 信任、错误与 displayMode 配置，禁止 TeX 授予 HTML/链接权限。只读 fragment 会生成真实排版 DOM，调用方加载 `style.css` 即同时带上对应公式字体；不创建 Editor 或 NodeView。HTML 源文仍保持原有只读原文行为。`style.css` 也统一便携表格单元格的段落节奏：格内最后一个内容块不留段距，空段落保留一行高度，避免编辑器与只读 DOM 量出不同行高；单元格字号与行高仍由各表面根排版决定。

Tiptap 固定为 3.31.3，mathematics 的 peer 仅接受 KaTeX 0.16～0.18。本包独立解析到 0.18.10。Desktop 的 [Vite 配置](../../vite.config.mjs)对 KaTeX 去重，正文与[会话公式及化学扩展](../../apps/renderer/shared/math/katexRuntime.ts)共用根依赖，当前锁定为 0.18.11。

上游已弃用 0.18.11。该版改变了 `strict` 回调签名，并让缺字提示遵循 `strict` 设置。正文和会话渲染使用 `ignore`，编辑器源码校验沿用默认值，均未传入自定义回调。升级时一起核对根依赖、Tiptap peer、流式公式、编辑校验及只读排版。0.19 超出当前 peer 范围，见 [KaTeX 0.19 说明](https://github.com/KaTeX/KaTeX/releases/tag/v0.19.0)和 [Tiptap mathematics](https://tiptap.dev/docs/editor/extensions/nodes/mathematics)。

`marked` 精确固定为 `@tiptap/markdown` 实际解析到的版本（现为 17.0.6），扩展选项的类型来自同一份声明。升级 Tiptap 时一起核对 [Markdown 扩展合同](https://tiptap.dev/docs/editor/markdown/guides/integrate-markdown-in-your-extension)。

受管 image 可以携带可选的 `assetId`（字符串或 null），与 src 分开，也可携带可选的 `linkHref` / `linkTitle`（字符串或 null）保留带链接图片与徽章的目标地址与标题（缺省为 null，旧 JSON 无需迁移）。DOM 分别使用 `data-asset-id`、`data-link-href`、`data-link-title` 保存身份，Host 可据此将展示地址替换为已接纳图片字节；只读预览不将图片包成可跳转 `<a>`。本包不查资产库、不推断 URL 身份或执行接管。Markdown 的图片源地址仍由调用方准备，写回时的受管身份绑定由 Host 负责。

`./references` 是仅依赖 schemas 的纯 JSON 链接/稳定引用变换入口，供 Backend 与 Revision 复用已准入 Pending 身份；它不加载 Tiptap、DOM 或路径解析。`encodedReferencePath` 只编码会破坏 Markdown 链接或 URI 还原的 ASCII 字符、英文圆括号和 Unicode 空白/控制/格式字符，中文与中文标点原样保留；`normalizedReferencePath` 仍可还原旧的全编码链接，Renderer 也共用这一份规则。引用标签上的文字（已删除、在其他项目、标题或通用“文档”）也只在这里定义一次（`documentReferenceLabel`），本包预览与编辑器标签共用，改文案只改这一处。引用一节或一段（引用节点的可选 `blockId`）的范围、标签和候选大纲也在这里：`readReferenceBlockRange`（标题块到下一个同级或更高标题之前，其他块只是自己）、`readReferenceBlockLabel`（“文档 › 上级 › 小节”，同名再补段首）、`readReferenceOutline`、`selectReferenceBlockDocument`（只留这一节的正文 JSON，供预览）。目标块已不在的引用与目标已删除的引用共用 `style.css` 里同一种失效外观（`data-block-status="missing"`）。`assertPortableMarkdownDocument` 使用本包唯一 canonical schema 做严格结构校验，Backend 不应另外构造近似 schema。

`./reference-occurrences` 是“被引用”按处列出的纯 JSON 规则，Backend 列表、设为引用与编辑器跳转共用：

- 前后文（`readSentenceContext`）：取命中所在的一句（句号、问号、叹号、分号、换行，以及后跟空白的英文句点为界），同一句里命中前不足 8 个字时带上前一句，两侧各最多 60 字，截断处加省略号。行内引用、公式等节点按调用方给的文字（`InlineAtomText`）拼进句子。
- 引用位置（`readReferenceOccurrences`）：按 referenceId 找到每个引用所在的根块与前后文。
- 可能提及（`readMentionPhrase` / `findTextMentions` / `locateTextMention` / `linkTextMention`）：按文档名去掉 `.md` 找；含汉字的名字两个字起找，纯 ASCII 三个字起找，ASCII 只做大小写折叠并要求词边界。只找普通文字，代码和链接里的不算；写成“名字.md”时扩展名一并算进去。第几处（ordinal）在每个根块里从 0 数起，列表、跳转选中和设为引用都按同一个函数数，序号才对得上。放行内内容的块类型列在 `definitions/workspaceInlineBlocks.ts`，与评论的文字位置共用，schema 新增这类块时要同步加上。

当前限制：名字被格式拆成几段文字（例如一半加粗）时认不出；只在基线正文里找，待审修订里的文字不算提及。

## 评论的文字位置

`./block-text` 的 `readBlockText` 给出一个根块里可以被选中评论的文字，评论定位（`@app/schemas` 的 `DocumentCommentQuote`）按它的 UTF-16 下标记位置。编辑器传 ProseMirror 节点，后端传 JSON，两边共用这一份，不另取 `textContent` 或 `textBetween`：

- 文字原样，换行是 `\n`，行内引用、公式等其他行内节点各占一位 `DOCUMENT_COMMENT_INLINE_ATOM`。
- 表格按单元格的出现顺序用 `\n` 连接，空单元格也占一行。
- 代码、HTML、图片、图表、公式块没有可选的文字，返回 null；空段落返回空字符串。
- `describeBlockName` 给出这一块叫什么（本地化消息，文案在 Renderer 的 workspace 目录里），图片、图表等没有文字的块靠它说清评论的是什么。
- 只看节点结构，不解释修订标记：编辑器正显示待审修订时，正文里同时有删除和新增的文字，调用方先还原成要比对的那一版再取。

## 收起时的文字

`./plain-text` 的 `markdownToPlainText` 把一段 Markdown 变成一行看得见的文字，给收起的评论卡片这类只显示摘要的地方用。它只分词，和正文解析用同一份 marked 与中文强调规则，不登记正文扩展，也不带编辑器和公式排版，可以同步调用。公式、`==高亮==` 等扩展写法原样显示。

## 用户触发的正文降级

`./block-event-admission` 处理 parser-wasm 输出的块事件，供回答另存、富文本复制和对话显示共用。用户点按钮时没有机会按报错改写正文，所以在严格准入之前先把收不进来的部分换成文字；Agent 与命令行写文件不经过这里。

- `describeUnavailableMarkdownImage`：一张不能当图片用的图留下什么。网络图片是链接，其他来源是说明文字，没有说明时分别用网址和文件名。
- `projectAvailableMarkdownImages`：把块事件里的图片换成独立图片块或上面的文字，并报告没带上的张数。可用集合为空时所有图片都换成文字或链接。
- `projectAdmissibleMarkdownBlocks`：规格不合格的图表围栏按原文留成 `json` 代码块；空的、没写完的或带未知 Linnya 标记的 HTML 注释留成 `html` 代码块。其他块不变。严格转换只会因为这两种块和图片拒绝整份正文，新增会拒绝整份的块时要在这里补上。

## 文档字数口径

`./document-text-units` 的 `countDocumentTextUnits` 是编辑器右下角字数与项目概览总字数的唯一计数入口，最终调用 `@app/schemas` 的 `countTextUnitsZhEn`，不另写标点表或正则。入参只要求节点类型、文字、属性和子节点遍历这一最小结构，前端 ProseMirror 节点与后端 JSON 节点都直接传入；遍历按节点结构懒执行，不把整篇文档转成 JSON，大文档不构造正文副本。

- 普通文字节点计入；同一段落里相邻文字节点先拼接再计数（`he**llo**` 算一个词），块与块之间不拼接。
- `htmlBlock` 计 `attrs.source` 源码（`fileHtmlBlock` 同口径）。
- 图片只计说明文字 `caption`，不计 `alt`、`title` 与地址。
- 文档引用、文献引用、公式、图表、音频、表格列引用等其余原子节点不计：它们的显示文字来自目标文档、来源库或节点属性，目标改名或来源变化不应改变本文字数。
- 复制、查找与 Markdown 输出继续使用各自的 `renderText`，不受本口径影响；已存版本的 `char_count` 不迁移，下一次保存时按本口径自然更新。

## 正式 Workspace 正文预览

`./workspace-schema` 拥有持久化 rootBlock 节点及 mark 合同。Backend normalization 仅转出这个入口；生产 Editor 的 conformance 测试验证注册表覆盖同一合同。标准 Markdown 与 Workspace 是不同正式模型，不通过 Agent Markdown 字符串互转来生成用户预览。

`./workspace-preview` 的 `createWorkspaceMarkdownPreview` 接收已投影 Pending 的 `WorkspaceMarkdownPreview`、调用方 Document、正文宽度、主题、AbortSignal，以及可选最大高度、交付高度和 locale。返回可挂载的静态 element、`completed` 和 dispose；不创建 Editor、不访问 Workspace、不自行请求资源（图片字节经调用方传入的 `loadImage` 取得）、不注册文档会话。所有消费方必须加载 `./workspace-preview.css`，正文为 14px / 1.7 行高，按可用宽度换行，颜色继承统一预览外壳。

- 图片：DTO 只带清单 `images`（键：有 assetId 用 assetId，否则用 imageBlock.id；值：来源和朝向校正后的原始像素尺寸），不带字节。预览按清单尺寸先留好位置，图片后到时文字不被顶动；字节经调用方的 `loadImage` 取得，本包不自行打开持久化 src，也不决定取哪一档清晰度。首屏只等首屏内的图片。全文默认全部立即取；调用方传 `deliverAtPx` 时，这个高度以下的图片滚到附近（上下 400px）才取，取失败的标 `data-preview-image="failed"`，其余内容照常。正文有可见图片而清单里没有、或调用方没给 `loadImage` 时明确失败，不伪装成完整预览。dispose 取消未完成的读取并释放已取得的图片。
- 按真实 DOM 布局逐 rootBlock 准备。传了最大高度（首屏）时，每块等图片和字体后测量，到与最大高度相交的块即停，屏下图表和图片不会初始化；未传最大高度时生成全部内容，不逐块测量，字体只在全部块排完后等一次，再统一给表格定级。读取已就绪的 `document.fonts.ready` 会让 Chromium 同步完成待做的样式和布局，每次还有一笔随已排块数增长的固定开销（5000 块时约 1 毫秒），所以全文路径不能逐块读取，否则耗时随块数平方增长。
- 全文的两种交付：不传 `deliverAtPx` 时整篇排完、图片全部取到才交付（位图、导出等要一次画全的消费方）。传 `deliverAtPx`（自己会滚动的 live 预览）时，正文排到这个高度就交付，其余的块在交付后分批接着往下排：每批生成节点、等一次字体（同时完成这一批的排版）、给这一批的表格定级，按上一批的实际耗时调整下一批的块数，使每批约 8 毫秒，批与批之间让出主线程；续排的块接在已交付的块后面，不替换已显示的内容。`completed` 在全部排完时兑现；续排失败时拒绝，调用方必须撤下这份预览（只排出一半的正文不能当作全文）；dispose 之后不再续排，按已结束兑现。调用方拿到 element 后必须在同一个任务里接入文档，续排靠真实排版给每批计时。空 Pending 投影可显示空白，但保存 schema 仍为 rootBlock+。
- `./workspace-presentation` 由正式 Editor 与预览共用文本/图片 DOM、根块语义、列表编号与公式排版；颜色 token 在 `./workspace-colors.css`。预览 CSS 显式拥有根块宽度、缩进、图片和引用排版，不继承 Editor 为手柄/交互预留的全局样式；真实 Electron 对照覆盖 Host CSS 的加载顺序。Editor 的交互和 NodeView 生命周期仍留在 Editor。
- 预览依据相邻根块已有的标题级别与列表类型给后一个块留白，首块不留空。只向前看，避免续排时改变首屏高度。段落、列表文字和引用的中西文自动留白不写入正文。间隔、字阶与适用场景见[长文阅读规范](../renderer-ui/docs/design.md#35-markdown-与长文阅读)。
- `./workspace-charts` 拥有唯一图表规则、主题、option、懒加载运行时和静态 SVG 出图；Editor 阅读面、PDF 和预览都消费它。预览按当前主题和宽度出图，重内容没有第二套简化实现。
- `./workspace-citations` 拥有引用去重、编号和参考文献派生/格式化。稳定文档引用只显示静态身份和标题，不递归挂载其他预览。
- 行内文档引用（`@`）的外观只在 `./style.css` 定义一次，预览 CSS 不另行覆盖；颜色只取 currentColor，随纸色与主题变化，渲染 worker 无 Host token 也能正确绘制。标签图标位与编辑器、画布同一 DOM 合同，本包不带图标资源：调用方经可选 `referenceIcon` 提供图标节点，在量高前就位；缺省只显示标题。
- 任务列表（`- [ ]`）的外观只在 `./style.css` 定义一次：不显示圆点，复选框与首行文字同一行，嵌套任务列表与普通列表各自按层级缩进。只用 `currentColor` 与 `em`，渲染 worker 无 Host token 也能正确绘制。只读片段与只读编辑态不给复选框加 `disabled`（避免原生灰显），而是设置 `tabindex="-1"`、`aria-readonly="true"` 并在样式与事件层阻断点击和键盘切换，保持外观与读屏勾选状态语义。选择器写成 `ul[data-type='taskList'] > li`，不要写 `li[data-type='taskItem']`：只读 fragment 的 `<li>` 带 `data-type="taskItem"`，而编辑态上游 TaskItem 的 NodeView 只给 `<li>` 写 `data-checked`，选择子项标记会让规则在编辑态失效。画布卡片自己的列表缩进规则（`canvasMediaContent.css`）优先级与本包规则相当，所以它为任务列表单独收回缩进。Skill 文件编辑器（`.markdown-file-editor-control`）使用 Host 的间距 token 与自己的层级节奏，样式留在它自己的 owner，没有并入本包；改任务列表外观时两处各自对照，避免漂移。正式 Workspace 正文的 schema 没有任务列表，`- [ ]` 在那里只是普通列表文字。
- 链接保持用户可读外观，点击不直接导航；文档打开和预览交互由统一外壳负责。dispose 或 abort 立即移除测量 DOM 和已交付正文，不留下异步复活的旧内容。

## 正式 Workspace 表格呈现

`./workspace-table` 与 `./workspace-table.css` 是 Workspace 表格唯一的外观合同，编辑器（编辑与阅读）、只读预览与画布卡片、PDF 共用；选择器只认 `table.table-block`，不依赖 `.ProseMirror`，编辑器只在其上叠加交互层。

- 外观：表头下实线、行间浅线，不画竖线与外框（有合并单元格时补浅竖线）；表头浅底、600 字重、默认左对齐；单元格字号为正文 × 0.875（预览以 `--workspace-table-font-size: 1em` 保持 14px），行高 1.55，等宽数字。颜色取 Renderer UI 语义 token，缺 token 的出图 worker 与 PDF 用 currentColor 兜底。
- 列宽：存了 colwidth 的列尊重存储宽度；其余按内容自动分列，最多到正文栏宽度，短表不拉满。`isCompactTableCellNode` / `isCompactTableCellElement` 判定短格（单个内容块、只有文字与行内 mark、单行、估算不超过 8em），短格加 `table-cell--compact` 不断行；长文本列最小 9em。
- 分级退让 `fitWorkspaceTable`：normal → tight（左右内边距 8px、长文本最小 6em）→ 交互表面 scroll（横向滚动，右侧渐隐）或纸面 wrap（字号降一档、去掉存储列宽、从最宽的列开始逐列放开短格直到放得下）。结果只写在 `<table>` 的 `data-table-fit` / `data-table-scroll` 上，不进入文档；判定用布局宽度，缩放的画布卡片结果不变。`observeWorkspaceTableFit` 供交互表面持续定级（下一帧执行，避免 ResizeObserver 同帧循环），`fitStaticWorkspaceTable` 供静态预览定级一次。
- 样式预设：table 节点的 `tableStyle` 取 `WORKSPACE_TABLE_STYLES`（默认、三线表、列分割线、全框线、斑马纹、强调表头），正式 schema 校验枚举。各表面只在非默认时给 `<table>` 写 `data-table-style`（`workspaceTableStyleAttributes` / `applyWorkspaceTableStyle`），无法识别的值按默认显示。预设只换线、表头与行底色，字号、内边距、短格与分级退让不变；底色只改变量或叠 `background-image`，编辑器的悬停、选区与 AI 列底色照常可见。三线表粗线、斑马纹与强调表头的颜色变量为 `--workspace-table-frame-rule` / `--workspace-table-band-wash` / `--workspace-table-accent-wash`，只读预览接自己的颜色（出图 worker 没有 token）。
- 本包不读写对齐；`align` 与单元格 style 中的 `text-align` 仍由各表面按原样输出。

验证入口：`pnpm --dir packages/markdown-document-core typecheck`；仓库根运行 `pnpm exec vitest run packages/markdown-document-core/src apps/renderer/domains/editor/features/chart-reading apps/renderer/domains/editor/features/citation apps/renderer/domains/editor/core/extensionRegistry.conformance.test.ts src/domains/markdown/features/normalization`。DOM 业务测试覆盖真实 ECharts SSR、公式、引用、受管/历史图片、屏下资源跳过与中途取消；实际字体、换行、主题和静态/详情一致性仍须在浏览器验收。

图表沿用 [ECharts SVG SSR](https://echarts.apache.org/handbook/en/how-to/cross-platform/server/) 的固定尺寸、关闭动画与 finally dispose 模式；无需在每张卡中保留交互实例。


对象判断直接复用 `@linnya/foundation`，不在校验器内维护另一份机械 guard。

### Workspace HTML 块

正式 Workspace 的 `htmlBlock` 与独立文件的 `fileHtmlBlock` 都把原文存为 `source`。前者是 `rootBlock` 唯一的内容子节点，带块身份和 `blockType=html`，不可包含行内节点，缺少字符串源码时拒绝接纳。后者仍采用标准 Markdown 文档的块分组和 marked token。两者不互转持久化 JSON。编辑器与历史视图用 Host 的 DOMPurify 受限配置展示，工作区不读取远程媒体，本地文件保留图片。独立的只读文档预览在不执行 HTML 的环境下以文本显示原文。显示层没有回写正文的权限。
