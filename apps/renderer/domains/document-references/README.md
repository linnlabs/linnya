# 文档间引用的 Renderer 能力

本 domain 展示“被引用”弹窗，不拥有正文、树或插件生命周期。`DocumentBacklinksPanel` 由 App 文档菜单装配；类型图标与“跳到来源里的那一处”都由 App 通过窄回调传入（`readIcon`、`openOccurrence`），Panel 不读取插件 store，也不依赖编辑器。

## 按每一处列出

列表走 Host 内部通道 `document-references:occurrences`（用例见 `src/app-hosts/linnya/application/document-backlinks`），分三组，空组不出现：

- 正式引用：来源 · 所在小节，下面是前后一句，引用处用与正文引用同一种淡底标出；Agent 修订会删掉的那一处标“待删除”。画布等非 Markdown 来源整篇一行，写出处数。
- 待接受：只在 Agent 修订里的引用，说明在哪篇里接受后才算。
- 可能提及：正文写到了这篇文档的名字但没建引用，名字画虚下划线，每行一个“设为引用”。那一段有待审修订时按钮不可用，并在行内写明原因。

顶部写“N 个文档中的 M 处引用，另有 K 处可能提及”，M 含待接受。Workspace 正式事件触发重读，刷新期间保留旧内容；关闭面板后晚到的结果不再写入。

## 跳转与设为引用

点一行时先重新核对来源仍在本项目（列表打开后可能已移动或删除），再交给 App 注入的跳转：打开来源，滚到那一块并标出，选中那个引用或那几个字，底部给“回到”本文档，回去后恢复离开时的阅读位置。规则在 Editor 的 document-references feature（`openDocumentOccurrence`）。待接受的引用不在正文里，只定位到那一块；非 Markdown 来源只打开文档。

“设为引用”走 `document-references:link-mention`。进行中所有按钮禁用，结束后无论结果都重读列表，因为同一段里其余提及的序号会随之变化；没改成时在弹窗里写一句原因（那一段刚有了修订、文字已改、来源不在了）。

行内 atom、@ 候选与悬浮预览仍由 Editor 的 document-references feature 拥有；后端身份规则与 SQLite 索引由 `src/domains/document-references` 拥有。业务测试在 `features/backlinks/__tests__/`。
