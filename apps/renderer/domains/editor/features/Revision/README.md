# Revision：数据库 Pending 的编辑器投影

Revision 展示 Markdown 数据库中的待处理修改，提供块级、行内与文档级接受/拒绝入口。数据库是唯一事实源；Renderer 不拥有另一套可独立恢复、删除或提交的 Pending。

文档打开、刷新、保存和提交的生命周期由 [document-session](../document-session/README.md) 统一编排。后端正文与修订事务见 [Markdown domain](../../../../../../src/domains/markdown/README.md)，跨进程合同见 [markdown-revisions](../../../../../../packages/schemas/src/markdown-revisions.ts)。

## 身份与状态

- 每个文档的每个 rootBlock 最多一条 Pending。继续编辑更新同一条记录，ID 保持不变，`revision` 单调增加；撤回后再次产生修改属于新的 Pending。
- `canonicalPendingSessions` 是当前后端快照按 blockId 建立的索引。待处理块数只来自这个索引，与文件是否正在显示、是否滚动到该块、是否已有行内标记无关。
- `activeRevisions`、revisionMark 和投影前后节点账本均为派生缓存。投影身份包含 Pending ID 与 revision；不能用 ID 相同判断内容未变化。
- 每次安装完整快照都替换 canonical、DTO 缓存及投影账本，包括空数组。缓存不能跨文档延续。
- 投影状态区分尚未展开、已完成和失败。未展开或失败不会删除数据库事实；全局增删统计只在所有块的统计完成后展示。单个离屏 Pending 也有文档级操作入口。

`definitions/revision.ts` 定义状态与公开接口；`store/revisionState.ts` 只保存数据、同步更新和暴露派生值；`orchestration/createRevisionRuntime.ts` 编排投影与用户动作；`useRevisionStore.ts` 提供按 Editor 实例取得运行时的入口。`runtime.ts` 是不引入 UI 组件的公开入口。

## 装载与显示

文档会话先严格装载正文基线，再调用 `installPendingSnapshot`。普通文档立即投影；开启延迟投影时，1500 个 rootBlock 或 100 条 Pending 起仅安装 canonical，随后由可见窗口请求投影。大文档无需展开全文便可接受或拒绝全部。

所有文档状态变换共用 Editor 域的串行队列。可见窗口入口每批最多处理 20 块，Shell 首批优先选出最多 8 个已水合的块。普通滚动换入的整组候选不超过两批时，串行队列内按当前文档重新判断。只有整组都是仍未展开且能在同一调用栈完成的普通文字更新，才合成一次同步提交，减少重复布局。其余保留原有分批，首开、跳转、纠偏、拖选和输入法组字不合批。纯更新窗口优先处理当前视口中心附近的候选，批内保留文档顺序。存在插入或删除时保留原有分组顺序。异步投影与新文档装载不得交错写同一个 EditorState。批次由 `orchestration/batchPendingProjection.ts` 推进公开的 `view.state`，最终从原始渲染状态一次性协调 DOM；禁止写不存在的私有状态字段。异步批次期间暂时停用输入，避免用户输入混入派生事务而漏记 dirty。

整批都是短单行文字更新、原段落只含无标记文字且无需还原引用时，可以在同一调用栈完成投影。工具来源、更新操作和空列表间隔不改变正文含义，其他元数据、四列缩进、结构变化、富文本或混合批次仍走完整异步处理。同步批次复用内容差异计划、位置映射、事务提交和账本登记，无需切换只读或创建表格对照块。不能把异步等待加入同步批次。

工具栏的展开、失败和增删数量都从待审记录按每组 128 个块派生。投影只需重算受影响的组，更换快照则重建分组。没有完整差异统计时不显示部分总数，离屏失败仍需提示。

投影账本保存每个块的原始节点及投影后节点，同时记录表格修订产生的临时历史块。投影新建的节点必须自带合法编号，否则用户首次编辑时会被补发编号，与账本对不上而无法保存。历史块不携带批注，批注只归正式根块。保存从账本还原基线，再提取用户后续编辑；不能只删除 revisionMark，因为表格及块类型转换本身也改变了结构。投影失败保留原始基线，并明确标记失败。

登记账本之前，通过 Markdown 的浏览器安全公开入口 `@linnya/markdown-domain/editing` 恢复未改文字的颜色和高亮，
与 Backend 接受复用同一规则。它只修改 marks，不改变位置或 Pending 身份；删除片段保留原样，新增／替换字素不推断呈现。
这不是新的 Markdown 颜色语法。完整边界见 [编辑保真](../../../../../../src/domains/markdown/features/edit-preservation/README.md)。

富文本 diff 的比较单元与编辑器位置必须分开：比较按 Unicode 字符及原子节点，片段的 `documentSize` 按 ProseMirror 规则计量（文字使用 UTF-16 长度，公式／引用等原子节点为 1）。不能拿比较单元数量移动选区或修改范围，否则 emoji 后方的修订会错位。

强调范围（bold/italic/strike）的首尾空白按 canonical Markdown 的 delimiter 边界比较；仅因空白移到强调外面而变化的 marks 不生成修订。这里只规范化比较用 marks，不改原始插入内容、位置或基线；真实空白增删、范围内部的格式变化与行内代码格式变化仍生成修订。

行内标记名单只包含不带属性的 bold/italic/strike/code；`link` 的 `href/title` 是独立的 `link` 字段，随 TextSpan 与 RichDiff 从基线和提议两侧提取，不混进 MarkName。链接完全相同不算变化，`href/title` 不同与粗体变化同一口径显示为删旧加新：相等与删除片段沿用原节点，新增文字按 schema 创建 link mark，语义 marks 在前、revisionMark 在最外层。引用水合拆分/合并 span 时保留链接且不合并不同链接；表格原表内显示、整表替换、插入与批量应用器走同一套比较和物化规则。含链接的提议不能走纯文本快速路径。

行内原子节点的比较键只含内容载荷：行内公式只比较 `latexSource`，引用只比较来源字段；节点身份（公式 `id`、引用 `citationId`）与引用的显示别名 `ref` 不参与比较。基线公式的 id 来自编辑器，提议侧由 parser 重新编号，同一公式两侧必然不同。marks 在相等区间另行比较，公式加粗等变化仍显示为修改。未改的原子以 equal 片段保留基线节点，预览与行内部分接受后身份不变；新增公式只取内容属性，由编辑器生成 id，不沿用 parser 的 `inline-latex-N`。每个原子单独成段，相邻的同内容公式或引用不会合并。块级与全文接受由后端重新导入提议 Markdown，块内节点 id 随导入重新生成，这一行为不在 Revision 内改变。

Markdown 解析和物化继续复用 [markdownRuntime](../../services/markdownRuntime/README.md)。单块 Markdown 缺少前一项和父项，全文文件写入的 Pending metadata 用 `listSeparatorBefore` 和 `listLevel` 保存间隔与层级。单项、批次、插入和 HTML 转列表的投影与后端接受共用 [pendingListAttributes](../../../../../../src/domains/markdown/features/pending-revisions/functions/pendingListAttributes.ts)。旧提议没有层级时保留单块解析结果，没有间隔时保留原列表的已知间隔。表格的原表内显示、整表替换与历史视图都属于显示策略，不改变数据库事务语义。

插入提议的占位块与修改提议共用[事务内转换](./utils/pending/pendingRevisionHelpers.ts)，层级、编号、标记和间隔都按解析结果写入。工具栏的转换命令面向用户点击，会把层级归零，对同类列表再次执行还会变回段落，审阅投影不使用它。

## 表格的 Pending

数据库里一张表只有一条整表 Pending；“改了哪行哪列”不存储，显示时比较得出。`utils/pending/table/tableRevisionProjection.ts` 在原表内显示：只留一张表，改了字的格显示旧字删除线加新字，新增、删除的行列整行整列标出。对不准时退回“旧表加新表”的整表显示。

- **对齐**：`functions/tableRevisionAlignment.ts` 参考 daff，先按表头配列，再用配上的列拼出行键做最长公共子序列。行列没有稳定身份，所以挪了位置的行显示为删一行加一行；同一空档里一半以上的配上列内容相同，才算“改了这一行”。列顺序互换、一列都配不上、合并单元格、一格多块、各行格数不一，都退回整表显示。
- **结构账本**：行列增删和对齐变化记在投影账本的 `tableStructure`（按投影后表格的行号列号），不写进文档。节点属性会被后端严格拒绝，节点 mark 会渲染成包住单元格的元素，所以都不用。保存时先按账本整行整列去掉，写回原对齐，再剥行内标记还原基线；预览按账本去掉删除的行列。表格、行和未改的格沿用原节点，所以未改的格照常编辑，保存时能还原成“原表加这次打字”。
- **装饰与结构锁**：`extension/TableRevisionStructureExtension.ts` 用节点装饰画行列底色。它还拦下改变待定表格行数列数的事务（Tab 加行、粘贴撑大、行列柄），以及改动新增、删除行列格内容的事务。新增行在还原基线时整行去掉，里面打的字会悄悄丢失。显示投影、装载等带 ephemeral 标记的事务不受限。按文档判断而不是看界面上有没有修订头，所有入口一起拦。改根块或单元格属性会让节点装饰丢失，插件发现后按账本重建，锁不随之失效。
- **计数**按“处”，与段落一致：格内每段增删一处，整行、整列各一处，只改了对齐的列各计一增一删。退回整表显示时仍按字数计。
- **占位格**：删除的行与新增的列交叉处两边都没有格，补一个空格占位，随行或列一起去掉。新建的格内容块必须显式给新 id，否则同名 id 会让 UniqueIds 的修复事务碰到只读格而被整条拦下。
- **决策**：整表接受、拒绝照旧。行内部分接受、拒绝落在新增或删除的行列里时明确报错，因为行列只能整表处理。产品目前没有挂载逐处接受的界面，“整行整列单独接受”尚未提供。

## 图表块的 Pending

图表是原子块，不拆成行内 mark，也不走文本 diff。`utils/pending/chart/` 是独立的块级计划：`applyPendingRevisionsToEditor` 在规划前先把 Pending 分流——
`newMarkdown` 恰好是一个 `linnya-chart` 围栏的 insert/update，以及目标块当前是图表的 delete，走图表计划；其余仍走原文本/表格路径。分流只看 Pending 自身，并复用
markdownRuntime 的统一准入，不重复解析图表 JSON。

- **insert**：占位块的内容替换为提议的图表，计一次新增；**update**：目标块的内容替换为提议的图表（规格未变则不动文档、不登记），计一次新增和一次删除；
  **delete**：文档不变，只登记一次整图删除。增删计数按“整张图”，不按字符。
- 原块保存在投影账本里。图表块 NodeView 通过 `readProjectionBaseline(blockId)` 只读展示对照（“查看原内容 / 查看提议”），不能用它提交；保存或拒绝仍从账本还原基线。
- Pending 期间图表块内容由数据库修订拥有：块内不提供编辑入口，块菜单也不显示“编辑图表”；先接受或拒绝。
- 无效围栏（只可能来自版本错位，后端写入时已准入）只让该条投影失败，不阻断同批其他块；数据库快照与基线保持原样。
- chart → 非图表的 update 暂走通用文本路径（新内容以插入标记显示），原图表由账本保存；尚未提供“原图表对照”的专门显示，列为已知限制。
- 正文、Pending 提议与原内容三种展示的阅读状态互相隔离（`document` / `proposed` / `baseline`），修订期间不播放更新过渡。

## 水平分割线的 Pending

水平分割线同样是原子块：没有行内文字，不拆成行内 mark，也不走文本 diff。`pendingMarkdownRuntime` 把单个 `HorizontalRuleBlock` 归为 `atomic-block`，
执行前经 markdownRuntime 的 materializer 得到 `rootBlock -> horizontalRuleBlock`（与完整文档导入同一分支）并只取内容块；
计划层据此选择整块 `block-replace` / `block-remove`，通过共用原子块应用器执行，不选 `content-diff`。Revision 不解析分割线语法，也不自己拼装节点。

- **insert / update**：目标块的内容整块替换为分割线，目标 rootBlock 的身份与属性不变；计一次新增，被替换的原内容非空时计一次删除（空占位不计）。目标本来就是分割线则不改文档、不登记修订。
- **delete**：目标内容块是原子块时文档保持不变，只登记一次整块删除；不能当作“内容已为空”而静默跳过。
- 原块保存在投影账本里，拒绝、接受前的基线读取与其他结构变换相同；预览、接受、拒绝和重开得到同一个 `horizontalRuleBlock`。
- Schema 无法表达分割线时投影失败（保留数据库快照与原始基线），不降级成空文本或普通段落。
- 当前内容是分割线、提议是文字的 update，沿用通用文本路径：块转换为文本块，新内容以插入标记显示，原分割线由账本保存；尚未提供对被删分割线的专门显示，列为已知限制。

## 独立公式与异常提议

独立 `LatexBlock` 与水平分割线共用 materializer 和 `atomicPendingRevisionApplier`：insert/update 以整条公式替换，
计一增一删（空占位不计删除）；相同源码不修改文档、不登记；delete 保留原节点，只登记整块删除。
行内公式继续作为文本 diff 的原子单元。`LatexBlockView` 直接渲染提议的公式，update 且原块也是公式时
通过 `readProjectionBaseline` 提供“查看原内容 / 查看提议”，Pending 期间关闭并禁止编辑面板。

多块 Pending 不属于正式合同：全文写入已拆成多条单块提议。多块或未知单块类型在投影前明确失败，
数据库快照、计数与原始基线保留；块头显示“这条修改无法预览”，只允许拒绝，文档级接受也被阻止。
单块解析不再使用 `detectBlockType` 正则猜测或截取第一块。公式/图表/分割线与文字互转时的被删原块专门展示仍未提供。

## 用户决策

文档级修订工具栏通过 `REVISION_TOOLBAR_OVERLAY_TARGET_KEY` 接收当前 Markdown 宿主的非滚动视口，
Teleport 到该视口后以局部绝对定位居中。不能再使用整个窗口宽度或侧边栏偏移推算位置；分栏宽度、
左右交换和折叠由宿主布局自然传递，正文滚动不移动工具栏。

块级与文档级接受/拒绝均通过文档会话调用同一个后端提交入口。请求携带正文版本、整份 Pending ID/revision 清单及本地基线。仅整篇决定且确认正文完全相同时，[文档会话](../document-session/README.md#提交合同)可显式指定数据库版本的正文，不重复上传。后端在同一事务中保存正文、更新或清除 Pending，并返回完整新快照；前端成功后才安装结果。失败不得改走全文保存或无条件清 Pending。

审阅期间用户改过正文的块（当前根块的内容与投影结果不同，无论是否已自动保存；只增减批注不算），整块或文档级接受按屏幕所见提交：
`mergeEditedAcceptances` 以 preview 方式剥离该块（删去删除标记的字、保留新增的字与用户输入），按块 id 覆盖提交基线，
并在决策里列为 `mergedBlockIds`；后端对这些块只清 Pending、不再用提议整块替换，其余块照旧按提议替换，整份接受仍是一个事务。
提议是按改之前的正文生成的，整块替换会静默丢掉用户输入。删除提议不走合并。

在新增文字里输入会继承新增标记，还原基线时随提议一起去掉，只留在屏幕上，接受这处修订时才写进正文。没有变化的建议原样留在屏幕上，保存、别处更新和处理别的块都不影响这些输入。远端更新或处理了这条建议时，显示会被换掉，安装前先调 `assertInsertionsUnedited`，新增文字被改过就停下并保留草稿。远端直接写入的冲突处理见 [文档会话](../document-session/README.md#本地草稿)。

行内部分接受/拒绝先在不可见的 transaction 中形成候选草稿，再提交已接受的基线和剩余提议。剩余内容仍更新同一 Pending；不能只改前端 mark，否则刷新后被拒绝的片段会重新出现。

接受/拒绝是数据库提交边界。普通撤销只作用于本地编辑：新快照经 `updateDocument` 以不进历史的事务落到当前编辑器，用户之前的输入仍能撤销，但撤销不会让已接受或拒绝的建议回来。建议和所在块的正文都没变时，屏幕上的显示和账本原样保留，不拆掉重画。表格、图表、公式、图片的建议以整块替换显示，显示之后不能再撤销该块里更早的输入。禁止扫描撤销后出现的 mark，把旧 Pending 隐式写回数据库。已经提交的正文可通过正式文档历史恢复。

本地删除块也先属于草稿。其 Pending 随正文保存，由后端 orphan cleaner 在同一事务中清理；UI 的删除事件没有直接删除 Pending 的权限。

## 复制时的“接受后”内容

复制给外部应用和 Linnya 内部粘贴都按“接受全部待审修订后”的内容：修订标记离开本文档就没有对应的待审记录。`runtime.ts` 的 `readAcceptedRoots` 按投影账本剥离选区里的根块（删去删除的字、保留新增的字），整块待删的块不带，表格“旧表加新表”的对照旧表不带；只有整张表都在选区里才按行列账本去掉删除的行列。不成整篇的选区（表格单元格选区）用 `acceptRevisionMarksInSlice` 只剥行内标记。两者只读修订状态，不改文档；不放进 `transformCopied`，因为拖动文字也走那个钩子。使用方见 `features/external-markdown/README.md`。

## 调试入口

`orchestration/devRevisionTest.ts` 提供开发期种子与诊断。种子先通过文档会话保存正文，再写入数据库 Pending；`inject` 通过正式刷新安装完整快照，`clear` 通过正式拒绝事务清理。`seed` 保留仅准备数据库数据的压测用途。调试代码也不能直接覆盖修订缓存、清除标记或另行保存正文。Renderer 只保留正式提交与开发期批量种子通道；旧的单块写入、单块清理和全文清理 IPC 已移除。

`functions/revisionMarkScan.ts` 仅读取当前标记供插入块投影校验和诊断使用，不承担撤销恢复或事实一致性判定；未显示标记的 Pending 可能仍在等待投影。

## 性能与观测

`observability/revisionPendingPerf.ts` 保留投影批次耗时采样，公开到 `window.__REVISION_PERF__`；文档首次装载指标由 Editor 的 open perf 采集。Shell 窗口调度的日志与采样仍由 `orchestration/shellPendingProjection/` 管理。

出现计数与行内预览差异时，先检查当前文档会话、后端 Pending 清单与每块投影状态。计数非零而没有 mark，可能是未展开或预览失败，不能据此修改数据库。提交失败日志包含文档身份、预期版本、Pending 数量和操作类型，不打印正文。

## 验证

核心回归位于 [文档会话测试](../document-session/__tests__/markdownDocumentSession.test.ts)，覆盖空快照、快速切换、同 ID 更新、清空后不复活、并发编辑、保存中输入和失败保留。水平分割线 Pending 的预览、拒绝、接受与重开使用生产 Editor schema 和真实 parser，位于 `utils/pending/__test__/horizontalRulePendingRevision.test.ts`。Shell 窗口、块 UI、引用及 Markdown 物化测试仍位于相邻模块；跨后端物化测试使用仓库默认 Vitest 配置。

独立公式及多块失败的生产 schema、真实 parser、KaTeX NodeView 与只读对照回归位于
`utils/pending/__test__/latexPendingRevision.test.ts`；后端真实 SQLite 写入/决策与准入失败保留见 Markdown domain 的 document-write 测试。

投影应用器只从 `store/revisionState.ts` 取得同一 Editor 的状态并同步登记统计；不回引 `useRevisionStore` 来实例化运行时。`useRevisionStore` 是现有文档会话的运行时门面（不是 Pinia state store）；编排继续由 `createRevisionRuntime` 持有，缓存和文档状态结构保持不变。

性能采样的类型与浏览器观测合同在 `definitions/revisionActionPerf.ts`、`definitions/revisionPendingPerf.ts`，运行实现位于 `observability/`。它们只记录修订动作/注入耗时，不拥有业务状态；`store/` 仅保留同步状态和投影批次登记。
