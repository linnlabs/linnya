# 复制给外部应用的 Markdown

块内容离开 Linnya 时得到的文字，以及块菜单里的“查看 Markdown 原文”弹窗。两处共用 `readExternalMarkdown`，弹窗显示的就是复制时写进剪贴板的那段文字。

## 规则（2026-12-06 确定）

外部应用读不到 Linnya 的待审修订、批注和图片引用，复制时换成外部能用的形态：

- 待审修订按“接受全部后”的文字写出：删掉的字不带，新增的字保留，不留修订标记。整块待删的块不写。尚未展开投影的块按屏幕所见原文写出，不计入待审数。
- 图片写成这台电脑上的文件路径（Markdown 用 `![题注](<路径>)`，富文本 HTML 用同一路径）。查不到文件的图片整块不写，弹窗里说明张数。
- 批注不带。Linnya 内部的 Markdown 会把批注写成 HTML 注释，外部文字不需要它。

Linnya 内部粘贴不走这段文字：剪贴板另带 `application/x-linnya-editor-slice`，里面是“接受修订后”的根块原样内容，图片和批注都保留。外部应用读不到这个类型。粘贴时仍执行各块的 `transformPasted`（图片、引用、文献身份换新），批注的编号由 Annotation 公开入口 `runtime.ts` 的 `remapPastedAnnotations` 决定（本文档内搬动不变，副本换新）。内容还原不了（例如复制后升级了应用）时照常走 HTML 粘贴。修订标记离开本文档就没有对应的待审记录，所以内部粘贴同样按接受后的内容。

## 结构

- `orchestration/readExternalMarkdown.ts`：选区切片 → Revision 的 `readAcceptedRoots` → `prepareExternalRoots`（去批注、去查不到文件的图片）→ 序列化。结果带一份差异统计，弹窗据此逐项说明。
- `orchestration/imageFileCache.ts`：复制事件要同步写剪贴板，图片路径却要问 App Server。选区里出现图片时先查好，按编辑器缓存；复制时只读缓存。同一地址指向的文件不会变，缓存不失效。还没查到就按“没有写出”处理。
- `adapters/imageFilesPort.ts`：调用 `markdown-images:resolve-files`。App Server 只给界面本来就能显示的图片返回路径，见 Host 的 `markdown-image-assets` 说明。
- `orchestration/openMarkdownSourceDialog.ts`：块菜单入口。选区跨了好几个块且包含这一块时看整个选区，否则只看这一块。弹窗打开前会等图片路径查齐。
- `store/markdownSourceDialogStore.ts` 与 `ui/MarkdownSourceDialog.vue`：只保存与显示算好的文字，复制按钮直接写系统剪贴板。

剪贴板写入在 `extensions/clipboard/ClipboardCopyExtension.ts`，内部粘贴在 `extensions/clipboard/orchestration/handleInternalSlicePaste.ts`。

## 验证

`__tests__/externalMarkdownClipboard.test.ts` 用带待审修订、批注、两张图（一张找不到文件）的文档走完：复制给外部的三种格式、粘回 Linnya 的图片与批注、内部内容还原失败时退回 HTML、弹窗与复制一致。路径查询的后端准入见 Host `markdown-image-assets` 的集成测试。
