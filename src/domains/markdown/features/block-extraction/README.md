# 抽成新笔记：Markdown 正文规则

把一篇 Markdown 里的一节或一块移到一篇新笔记。本 feature 只有纯规则（输入正文 JSON，输出新正文），不读库也不建文档；建文档、事务、改写别处引用的编排在 Host 用例 `src/app-hosts/linnya/application/markdown-block-extraction/`。

## 抽哪些块

`readBlockExtractionSelection` 与段落/小节引用用同一个范围：选中标题时抽整节，到下一个同级或更高标题之前，下级小节一起走；选中其他块只抽它自己。参考文献块由编辑器按正文里的引用自动重建，不属于某一节，落在范围里也留在原文。抽走的正好是全部正文时返回 `whole_document`，那等于给文档改名，不做。

默认名称取标题文字并去掉前面的序号（“一、”“（一）”“1.2”“第一章”等），序号只在原文的排列里有意义；段落取到第一句话结束，过长时截断。

## 拆分

`splitBlockExtraction` 输出三样：新笔记正文、原文新正文、引用改指表。

- 新笔记里的块全部换新 ID，引用身份（referenceId）也重新发。原文的旧版本仍带着旧 ID，恢复旧版本时不能和新笔记撞上；图片出现位置的投影表按块 ID 全局唯一。
- 原处留引用（`keep: 'reference'`）时，原位置换成一段，只放一个指向新笔记整篇的引用；`keep: 'nothing'` 时直接去掉。
- 批注跟着所在的块走。

## 别处的引用

指向被抽走部分（某个块或小节）的引用改指新笔记里对应的块；引用整篇原文的不动，原文还在。引用的目标不能原地改，因为历史和撤回按 referenceId 对账，所以每一处换新的 referenceId（`retargetExtractedBlockReferences`）。原文里抽走部分以外的引用同样改指；抽走部分内部互相指的引用随块一起搬，不算“别处”（`countSourceReferencesOutsideExtraction`）。

`hasExtractionPendingConflict` 判断一篇文档里有没有挡住抽出的 Agent 修订：修订所在段落里有指向被抽走部分的引用，或修订本身带着这样的引用。修订接受时整段替换，会把旧引用原样写回（指向原文里已经不在的块）或让改写落空，所以先让用户处理修订。抽走范围里有修订时同理，由 Host 用例拒绝。

## 测试

规则经 Host 用例的业务测试 `src/app-hosts/linnya/application/markdown-block-extraction/__tests__/` 用真实 SQLite、提交入口与 Agent 修订走完整链路验证。
