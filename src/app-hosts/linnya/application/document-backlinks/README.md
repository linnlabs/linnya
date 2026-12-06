# 被引用：按每一处列出

Desktop“被引用”弹窗的 Host 用例。合成三方事实：引用索引（`src/domains/document-references`）给出谁引用了目标，Workspace 投影给出来源身份与项目，Markdown 正文与待审修订给出每一处的位置和前后文。只走 Host 内部 IPC 通道 `document-references:occurrences` 与 `document-references:link-mention`；插件门面仍只有按来源聚合的分页列表。

## 列出

`readDocumentBacklinkOccurrences` 返回三组：

- 正式引用与待接受：来自引用索引，规则见 Markdown 域 `features/document-references` README。非 Markdown 来源（如画布卡片）没有正文位置，整篇一行并给出处数。
- 可能提及：同项目内正文写到了目标文档名、却没有建引用的地方。先用最新版本的 JSON 文本做 SQL 粗筛，再按 `@linnya/markdown-document-core/reference-occurrences` 的规则逐篇确认；按来源文档名排序，最多 50 处，超出时标记截断。返回里带上这次用的名字，跳转时按同一个名字数第几处。

范围沿用引用索引：来源与目标同项目且不在回收站，否则整条不出现、不给片段；目标本身越界或已删除时什么都不给。单篇正文损坏只影响它自己：这一篇按整篇一行列出、不给前后文，其他来源照常。前后文里，指向目标的引用写成编辑器标签同样的“文档 › 小节”，指向别处的引用写目标的当前标题（看不到时写“文档”），公式写源码。

## 设为引用

`linkDocumentMention` 把那一处文字换成行内引用，原文字的加粗等格式留在引用上。提交与用户在编辑器里改正文走同一入口：版本与待审修订都要和读到的一致，引用索引同事务更新，记入操作记录，并广播文档变化，来源若在别的标签里打开会按远端变化合并。

没有改正文的几种结果都需要用户处理，不是程序错误：那一段有待审修订（`pending_revision`，修订是整块替换，接受后会冲掉新引用）；那处文字已经改了，列表过期（`mention_changed`）；来源或目标已删除、移出项目（`unavailable`）。

业务测试：`__tests__/documentBacklinkOccurrences.integration.test.ts`，用真实创建/写入 provider、SQLite、Agent 修订与接受/拒绝走完整链路。
