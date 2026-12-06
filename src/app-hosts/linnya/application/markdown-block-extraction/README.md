# 抽成新笔记

编辑器块菜单“抽成新笔记”的 Host 用例。合成三方：Markdown 正文规则（`src/domains/markdown/features/block-extraction`）决定抽哪些块、怎么拆、别处引用怎么改指；Workspace 建文档、查同名与文件夹；引用索引找出别处有哪些文档引用了原文。只走 Host 内部 IPC 通道 `markdown-block-extraction:preview` 与 `markdown-block-extraction:extract`，不进插件门面，Agent 也不调用。

## 预览

`previewMarkdownBlockExtraction` 给对话框用：抽哪一节、到哪里为止、几个块、带走哪些小节、别处多少处引用会改指、多少条批注跟着走，以及默认名称。同时带回这次读到的原文版本与 Agent 修订，抽出时据此确认原文没再变。默认位置（原文所在文件夹）由列文件夹的接口给出。

不能抽时返回 `blocked`，都需要用户先处理：要抽的块里有 Agent 修订；别处指向这里的引用涉及 Agent 修订（带那篇文档的名字）；这一节就是整篇正文。原文已删除、移出项目或那一块已不在时返回 `unavailable`。

## 抽出

`extractMarkdownBlocks` 在一个写事务里完成全部改动：新建文档、写新笔记正文、改写原文、改写别处的引用。任何一步失败整次回滚，不会留下半份新笔记或只改了一半的引用。正文改动与编辑器保存走同一个提交入口（`PendingRevisionApplyService.commitEditorBaseline`），版本与修订校验、引用索引和图片归属在同一事务更新，每篇各记一条操作记录。事务提交后再广播文档变化，打开着的标签按远端变化合并。

没有抽出的几种结果都需要用户处理，不是程序错误：原文在预览后又被改过（`changed`，对话框按最新内容重新预览、让用户再确认）；所选文件夹里已有同名文档（`name_taken`，不自动加序号）；所选文件夹已删除（`folder_unavailable`）；以及与预览相同的 `blocked`、`unavailable`。

## 已知限制

- 别的标签里打开着引用这一节的文档、且同一段有未保存的本地输入时，合并远端变化可能用本地内容覆盖改指，那处引用退回为指向整篇原文。
- 回收站里的文档不改；恢复后其中指向被抽走部分的引用显示为整篇原文。

业务测试：`__tests__/markdownBlockExtraction.integration.test.ts`，用真实 SQLite、Workspace 写入、Agent 修订和回滚走完整链路。
