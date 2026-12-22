# 正文里的评论

正文的评论存在哪、怎么跟着文字走、在正文旁怎么摆。卡片、分组卡片和输入框本身来自[评论域](../../../comments/README.md)，这里负责接到正文上。界面文案和正文格式里仍叫“批注”（Annotation），是同一件事。

## 存在哪

- 持久化事实只存在于 `rootBlock.attrs.annotations`，与正文共同进入同一个 `content_json` 文档版本。
- CommonMark 不保留空段落；带批注的空 `baseBlock` 会先序列化为不可见的 `linnya-annotation-anchor:v1 empty-block` HTML comment，再输出与其他块完全相同的 Annotation comment。导入时锚点恢复空 rootBlock，批注仍归属该块。
- Markdown 导出把每条批注写成相邻的 `<!-- linnya-annotation:v1 ... -->`；普通 `<!-- comment -->` 导入时由 admission 边界补齐身份。
- 所有持久化新建都调用 `createMarkdownAnnotation()`，统一生成 `confirmed` 初态；不是 Revision pending。
- Review 工具和 `edit_file` / `write_file` 最终都进入 Markdown Annotation 的统一 mutation 用例。普通 comment 创建批注；保持稳定 ID 修改 canonical comment 会编辑批注；删除 canonical comment 会删除批注；同次正文变化仍单独进入 Revision。
- 后端写入的批注由[文档会话](../document-session/README.md)同步，本模块提供判断与追加函数。远端只多了批注时原地追加：事务标记为 `internal`，不触发自动保存，也不进入撤销历史，正在写的评论保留；所在段落已被删除时放弃该段批注。其他变更随正文快照一起安装。
- 禁止恢复 annotations 表、Annotation CRUD IPC 或另存一份 sidecar 数组，否则正文版本与批注会再次产生双真相。
- 复制粘贴：复制给外部应用的文字不带批注；Linnya 内部粘贴原样带上，编号由 `remapPastedAnnotations` 决定：本文档里剪走再粘贴是搬动，编号不变；原来那条还在，或来自别的文档，就是副本，批注和回复都换新编号。规则见 `features/external-markdown/README.md`。
- 文档打开后，编辑器把正文里的批注按[评论接口](../../../comments/definitions/documentCommentsController.ts)登记给顶栏、右侧列表和卡片，新增、修改、解决、回复、删除都从这里走（[`editorDocumentComments`](./orchestration/editorDocumentComments.ts)）。接口跟着文档走：重装正文时沿用，切换或关闭文档后所有操作都返回失败。每次按键只重读变了的段落。
- **评论不进撤销历史，写完立即保存。** 撤销拆合段、整段删除时，当时的整项批注属性会被写回来；[`annotationLedger`](./functions/annotationLedger.ts) 记着每条最新的样子，撤销、重做之后以它为准改回，后来写的评论不会丢，删掉的也不复活。

## 指着哪几个字

批注带 `quote` 时说的是段落里的几个字，没有时说的是整段。`quote` 的格式与找回规则由 `packages/schemas` 的 `document-comment-quote.ts` 负责，一段里哪些字可以批注由 `@linnya/markdown-document-core/block-text` 负责，前后端共用，本模块不另写一套。

- **位置只在编辑器里跟踪**：[`AnnotationAnchorExtension`](./extensions/AnnotationAnchorExtension.ts) 记每条批注现在对应的范围。打开和整篇重装时按 `quote` 找回，之后随每次编辑映射；打字不产生事务，也不写文档。紧挨着两头打的字不算，里面打的算。
- **找不到就退回整段**：范围里的字被删光或整个换掉时，在这一段现在的文字里再找一次，仍找不到就是“原文已改动”。每次缩短、删掉之前的样子都留着，撤销时接回原来的长度。
- **保存前写回**：文档会话在保存开始时调用 `writeBackAnnotationQuotes`，只写变了的。这个事务标为 `internal`、不进撤销，所以不会把文档重新标成未保存。原文找不到、或只找回开头一截的不写，存着的那份是以后找回来的唯一依据。
- **与远端合并**：`quote` 是推算出来的，合并时不参与冲突判断（`rebaseKeepingQuotes`）。否则本地只是打了字，远端有人回复，就会被当成两边改了同一条批注。
- **拆段、合段**：批注跟着那几个字走。拆段后搬到字所在的新段落；合段时后一段的批注（含整段的）搬到合并后的段落。搬动与拆合是同一步撤销。连字一起删掉的段落，批注随之删除。
- **待审修订**：没接受的新增不是正文，标为删除的字还在正文里。接受、拒绝时提交的正文直接带上决定后的 `quote`，两者始终是同一个版本；被整段替换的原文，接受后指到替换它的新文字。

已知限制：大文档里还没展开显示的待审块，编辑器没有它接受后的文字，只能在重装后按旧原文找回；原文本身被改掉的会退回整段。

## 正文旁怎么摆

[`useEditorComments`](./ui/useEditorComments.ts) 是当前编辑器里唯一一份显示状态：正在看哪条、正在写哪条、弹出卡片开在哪。列、弹出卡片、段落图标和正文标记都读它。

用户选的显示方式、窗格宽度和右侧列表一起决定摆法（[`resolveCommentSurface`](./functions/resolveCommentSurface.ts)）：

| 情况 | 正文右侧 | 段落图标 | 点标记、点图标 |
| --- | --- | --- | --- |
| 卡片，窗格放得下 | 排一列 | 悬停出现，点它写一条 | 在列里打开那条 |
| 卡片但放不下，或只看图标 | 无 | 有评论的常驻并显示条数 | 弹出这一段的卡片 |
| 右侧列表打开 | 无 | 同上 | 只选中，在列表里看；写新评论仍用弹出卡片 |
| 隐藏 | 无 | 悬停出现 | 标记不显示，只画正在看的那条；写新评论时恢复成卡片 |

- 段落旁只显示未解决的，条数也只数未解决的；已解决的在右侧列表看。
- 同一段的评论合成一组，按文字先后排，评论整段的在最前。只有一条时是独立卡片。
- **让位**（[`layoutCommentGroups`](./functions/layoutCommentGroups.ts)）：平时每组与段落齐平，放不下时从上往下依次让开；正在看、正在写的那组不动，上面的往上让、下面的往下让。到文档开头让不出地方时整串下移。
- **正在写的评论**跟着文档走（`editorDocumentComments` 的 `draft`），换显示方式、窗格变宽变窄、远端更新重装正文都不丢。点输入框以外的地方，或者用快捷键、侧栏切到别的文档、关闭窗口：有内容就保存，空的取消；太长存不下时留在原文档，输入框下写明原因。
- **新评论里 @ 了 Agent**：写进正文以后由 [`useEditorComments`](./ui/useEditorComments.ts) 交出去，按回车和点外面收尾一样算写完。切换、关闭文档时的收尾只保存、不启动：人已经离开，运行的结果和失败原因都没有地方显示。`whenSaved()` 等的是最近一次写评论要求的保存，上次没存上时再存一次。
- 只看图标时，段落图标上的圆点表示这一段有评论在等用户处理。
- 说的是整段、或原文已改动的评论没有字可以标，改为突出整段。

### 列的位置与性能

列挂在 `.annotation-layer` 里，与正文同处一个滚动容器，滚动时位置不变，不需要逐帧计算（[`useCommentColumnLayout`](./ui/useCommentColumnLayout.ts)）。

- 段落位置只在正文高度变化、段落换上换下或增减评论时重量。同一行里打字不重量，这是有评论和没评论的长文打字一样快的原因。
- 只挂视野上下各 600px 内的组，正在看、正在写的始终挂着。没挂上的组用 [`estimateCommentGroupHeight`](./functions/estimateCommentGroupHeight.ts) 按样式变量和字体算高度，挂上后以实测为准。**改收起状态的卡片样式时要同步这个函数**，否则往回滚时已经在看的卡片会跳。
- 只有打开、收起、增减评论引起的移动有过渡；正文改动带来的移动与正文同一帧到位。
- 挂载目标从当前编辑器向上找，不能用字符串选择器：同屏可能有另一份文档。

## 没有入口的部分

[`runAnnotationAi`](./orchestration/runAnnotationAi.js) 按一条评论让 Agent 续写。旧卡片上的“AI”按钮已去掉，“在评论里 @ Agent”也不用它，等着删除。
