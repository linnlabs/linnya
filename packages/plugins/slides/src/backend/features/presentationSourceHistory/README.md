# Presentation source history

成功版本保存 deck.js 的 checkpoint/patch，当前文稿单独保存最新物化结果。失败 draft 不是成功历史。
本 feature 拥有源码编码、重放、稀疏链计划与恢复编排；仓储拥有 SQL，Core 拥有时间保留规则。

普通源码写入在校验读取基线后，按入库的换行规则逐字比较当前成功源码，保留编辑身份标记。相同则成功返回当前版本与 `changed=false`，不编译、不更新时间、不记账或启动维护。失败草稿是当前可编辑内容，仍走构建以便重试或修复。显式历史恢复和人工撤销使用各自的提交路径，不能被普通写入去重吞掉。

## 链不变量

- revisionId 是不可变身份，revision 是严格递增的序号；允许序号有空洞，不重新编号。
- parentRevisionId 指向实际前一个保留版本，不通过 revision 减一推断。
- 全链首个版本必须是自包含 checkpoint；局部读取可从中途 checkpoint 开始，不要求加载其父源码。
- 同一次重放中，checkpoint 和 patch 均验证父身份、base hash 与 source hash。
- patch 不划算、累计 patch 达到源码体积或到达定期 checkpoint 时，继续复用同一编码规则。

## 稀疏重链

`planPresentationSourceCompaction` 单次重放原链，校验所有源码（包括待删除版本），只保存保留点的新载荷。
最旧保留点变成 checkpoint，后续点相对上一个实际保留点编码。源码 hash 和版本身份保持不变。
计划不执行 SQL，不处理图片，不发布文档更新。调用方必须先合并 current、draft base 和会话 Undo/Redo 提供的 requiredVersions 等必保依赖。
所有版本都继续保留时，重放与 hash 校验照常执行，直接复用原链及其 checkpoint/patch 编码，不重新计算整条链的 diff。
这类维护不能因为没有版本可删除，反而挤占刚保存后的预览读取。

`PresentationHistoryRuntime` 在最后一次成功提交后静默一秒再维护，连续提交会合并并推迟维护时间，
避免重链的同步计算抢在提交回执或 preview/RenderModel 刷新之前执行。失败只记诊断，不回滚成功保存，
下一次成功提交会再尝试；只打开历史面板不触发压缩。维护与正式编译共用文稿级执行作用域。
插件停止时取消尚未开始的维护、等待已经运行的维护完成，再停止共用 build Worker。
仓储提交前再次核对 current、完整 revision 身份集合和 draft 身份，在同一即时事务写入新链、资产引用和删除旧行。
draft base 必保；存在失败草稿时仍可压缩源码，但暂停资产释放，避免删除草稿尚未形成成功引用的图片。

## 版本上下文与资产

每次成功提交同时保存源码执行时实际注入的主题和采用的 image/SVG asset IDs，失败构建不产生成功引用。
主题来自编译输入，而不是输出 DeckSpec.theme：源码可能一边引用旧 DECK_DESIGN、一边输出新主题，二者不能混为一谈。
`presentation_revision_contexts` 保存主题，`presentation_revision_assets` 保存轻量引用，均随 revision 删除。
旧版本缺少引用时，对所有保留点只读重建，全部成功才执行压缩；不从当前文稿借用主题。
旧源码依赖已丢失的隐式主题或资源时，无法凭空恢复：报告维护失败并保留历史，而不是猜测后删除。

不再可达的 binding 与 `presentation_asset_releases` 待释放记录同事务更新；Host 门面只解除精确文稿归属，
物理字节仍由既有 Asset GC 处理。失败后待释放记录保留，下次维护重试；若资产已被后续版本重新使用则撤销释放。
其他文档、项目或会话仍引用的图片不会被此次释放删除。Brush 同样复用图片资产链，不另存历史位图。

历史列表查询只读取元数据列，不读取再丢弃 checkpoint/patch。
历史面板与 `linnya restore`（对话 Shell 和外部终端相同）共用 history 的恢复入口。请求带目标 versionId 和 expectedCurrentVersionId，编译前与提交时均校验 current。
恢复使用该历史版本主题、只读资产解析及正式编译链，随后新建 origin=restore 的成功版本、清除旧 draft，
同步更新 VFS 文本快照并发布标准 workspace.document.updated；不把 current 指针倒回旧版本。
恢复来源的版本 ID 与时间随新 revision 同事务保存，不设来源外键，避免阻止旧版本清理；来源被清理后仍能显示原时间。
连续恢复记录本次实际选择的来源，不追溯替换成更早来源；普通提交不继承。v7 补齐列，未记录来源的旧恢复不猜测回填。
旧的仅凭 revision 数字恢复入口已移除，避免绕过冲突检查或借用当前主题。

## 每一版改了哪几页

新建或提交版本时，在同一事务里算出相对上一版的页面变化，存进 `presentation_revisions.change_json`，
历史列表原样返回给 Host（合同见 [Core 历史规则](../../../../../../../src/domains/document-history/README.md#每一版是谁改的改了什么)）。
每页规格先去掉不影响画面的内部身份、源码行号和布局重放数据，也去掉页码（[`presentationPageContent`](./functions/presentationPageContent.ts)），
再由 [`alignPresentationPages`](./functions/alignPresentationPages.ts) 找出两版的页怎么对应，依次认定：
内容相同且前后次序没变的页没有变化；内容相同但换了次序的是移动；内容不同但 `slideKey` 相同的是改动；
夹在同样两页之间剩下的页按顺序两两配成改动，多出的算新增或删除。所以中间插页不会让后面的页都算改动，原位改写也不会说成删一页加一页；
作者没写 `slideKey` 又把一页改得面目全非时，也会按位置配成改动，这是有意的近似。
页码按这一版，删掉的页只计数；没有页面差异（只改标题、主题）记为整体改动。

这份说明相对提交当时的上一版；稀疏压缩删掉中间版本后，与列表里相邻那一版可能对不上，不重算。
v12 加列，加列前的版本不回填，界面只显示时间。新建与提交时同一事务把版本身份经 `recordDocumentChange`
登记给执行者（文件工具、界面人工编辑与撤销重做），历史面板据此说出“谁改的”。

## 逐页对比两版

插件私有 `slides:history-compare` 把选中的版本与当前版本逐页对比；选中的就是当前版本时，与它的上一版比；只有一版时返回 null。
页面对应与上一节用同一份 `alignPresentationPages`，所以列表里说的“修改第 2–3 页”和对比里看到的一致。

- **两边都从源码重新编译**，当前版本也不用已保存的物化结果：编译规则升级过的旧稿，若拿两个编译器的产物比，会把编译差异当成用户的改动。
- **只渲染要画的页**：没变和只换了位置的页只回页码。
- **圈哪些元素**（[`comparePresentationPages`](./functions/comparePresentationPages.ts)）：有内容改动时只圈内容改了的元素。自动排版下，
  一段文字多一行会把下面的内容整体推下去，全圈出来就看不出真正改的是哪里；整页只有位置变化时才圈挪动的元素。页码不圈。
  只改背景或备注时画面上没有可圈的位置，用 `scope` 说明。
- **圈在哪里**（[`attachComparedSlides`](./functions/attachComparedSlides.ts)）取渲染结果，不取编译位置：文字框在渲染时按真实折行长高，
  编译位置会圈漏后几行。纯文字圈到首行顶、末行底，不含文本框内边距，免得压住排得紧的相邻文字。

与只读预览一样，不写当前物化、PPTX、截图缓存或文档事件。

## 只读预览

插件私有 `slides:history-preview` 重建源码并返回既有 RenderModel，不写当前物化、PPTX、截图缓存或文档事件。
图片和 SVG 只能从既有绑定读取，不能下载、重新生成 Brush 或重新接管文件。当前编译器升级可能改变历史视觉，
历史承诺是源码与已拥有资源，不是冻结旧版渲染引擎的像素快照。
前端仅保留一个历史 RenderModel 和选中页的一张 bitmap；切页/关闭取消栅格请求并释放 bitmap，
后端已发出的 IPC 编译结果在关闭后丢弃。详见 [只读预览](../../../renderer/features/presentationHistory/README.md)。

## 给 Agent 的统一版本与源码对比

`PresentationHistoryRuntime.listRetainedForDiff` 返回全量仍保留版本的元数据与 `revisionKind`（`codegen` / `edit` / `restore`），`resolveAndReadDiffPair` 在 `PresentationRevisionScope` 互斥作用域内原子选版并重放两版源码；两者经文档 hook 的 `versionDiff` 能力接入宿主统一 Core CLI（`linnya history` / `linnya diff`，对话 Shell 和外部终端相同）。unified line diff 由 `@linnya/text-diff-core` 与 Core 统一计算，而 `slides.manual_edits.v1` 领域摘要由 Slides `versionDiff` 提供；存储补丁编码继续单独服务持久化重放，不耦合展示 Diff。

参见 [后端总览](../../README.md)、[Core 历史规则](../../../../../../../src/domains/document-history/README.md)、
[文档类型合同](../../../../../../../docs/plugins/guides/05-document-types.md)。


## 人工编辑撤销与保存预算

人工编辑的 `commitDeferredRestore` 在既有文稿作用域内恢复历史源码和历史主题，创建新的 edit revision；事务继承所恢复版本的精确资产引用，不运行 PPTX assembler。同一异步调用链可重新进入文稿作用域并复用资产与主题；独立调用继续排队。作用域退出会撤销持有标记，防止继承 AsyncLocalStorage 的延迟维护误认为仍持锁。正式历史面板恢复仍保留原有语义。

源码差异压缩的搜索预算为 10ms；到时 diff 算法产生更粗但仍精确可恢复的替换记录，再按体积决定 patch/checkpoint。定期 checkpoint 和累计体积已达阈值时直接保存全文，不先计算无用 diff。该预算限制压缩搜索，不是整个提交的硬超时，不会丢弃用户修改。重建继续校验 base/source hash。

`PresentationRevisionScope` 是文稿写入口的必需依赖；人工编辑和普通源码写入都使用带作用域的 builder，不向调用方暴露 raw builder 的避锁约定。

持久化与历史运行时的窄协作合同：仓储直接消费 `functions/presentationSourceRevisionCodec.ts` 的纯编码能力与 `definitions/presentationSourceRevision.ts` 的版本合同；历史运行时直接消费 persistence/definitions 的错误与端口。两边不经对方的聚合 index 引入整套运行时。
