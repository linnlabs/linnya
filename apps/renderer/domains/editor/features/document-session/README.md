# Markdown 文档会话

本 feature 是 Renderer 中 Markdown 文档打开、数据库快照刷新、草稿保存及修订提交的唯一生命周期 owner。Workspace file-manager 负责文档类型分派与导航顺序，App mutation orchestration 只转发数据库变更通知，Revision 负责显示投影；这些调用方不再自行拼接或合并文档 JSON。

## 状态与流程

每次打开生成独立会话身份，绑定 documentId、最后安装的正文/Pending 快照、正文基线和 UI 通知端口。其他模块只通过 `readMarkdownDocumentSessionId(editor)` 只读当前文档身份；编辑器装配处把它注入文档引用扩展，`@` 候选据此去掉当前文档（文档引用不直接依赖本模块，避免把 Electron 网关带进内嵌编辑器）。即使 A→B→A 复用同一个 Editor，旧 A 的异步响应也不属于新的 A。关闭首先解除身份，再通过同一个串行队列清理投影。

打开、刷新、保存、决策及按需投影共用 Editor 域的 `serializeEditorMutation`。每次异步读取后都验证会话归属，首开、刷新和提交结果共用同一个基线安装端口，确保大文档虚拟化准备不会只在首开执行。安装端口向加载实现传入是否同一会话重载：只有已有快照的刷新和提交后重装才接续编辑器临时状态，首次打开和切换文档必须从插件初始态开始。完整打开流程可被调用方等待；禁止使用未等待的 nextTick 异步任务完成正文安装。

会话把正文版本、Pending 清单和严格校验后的 ProseMirror 正文基线作为一份快照持有，安装后释放传输 JSON。初次装入时会话和视图共享基线，后续编辑靠不可变节点隔离草稿。三方合并产生不同的正文时，先重新严格校验，再交给原子装载入口。修订决策复用所见版本的基线，普通保存仍重新读取数据库快照并合并。空 Pending 清单同样是必须安装的完整事实。正文与 Pending 都未变时无需重建编辑器。批注位于正文 rootBlock attrs，随同一份快照更新，不再独立发起第二次读取。远端只在旧批注之后多出批注时，原地追加并推进基线，不重建编辑器，光标、撤销历史和批注草稿都保留；刷新和保存读到新版本时都按这条规则接收。存在待处理修订时同样适用。追加与推进基线必须一起完成，否则随后删除该批注或所在段落，保存时会误报冲突或把批注带回来。

`refreshMarkdownDocumentSession` 供变更通知使用，失败经会话端口提示。`syncMarkdownDocumentSession` 供需要结果的流程（如文档审阅）使用，返回同步后的正文版本，失败时抛错。

Editor Service 通过 `onSnapshotInstalled` 在首开、刷新及修订接受/拒绝后统一更新批注与字数；原子 `EditorState` 安装不会触发普通输入的 `onUpdate`，不能只依赖输入事件刷新统计。字数计算继续在 idle 执行，并核对当前文档身份，避免切换后用旧会话更新状态栏；计数与后端保存统一调用 `@linnya/markdown-document-core/document-text-units` 的 `countDocumentTextUnits`，直接传 ProseMirror 节点而不转 JSON，口径见该包 README。

## 本地草稿

Revision 的行内显示不是可保存正文。会话通过 Revision 的公开基线读取方法还原投影，再按 rootBlock 身份把本地草稿与远端基线作三方合并。不同块、独立属性以及无冲突的新增块可以合并；同一内容的并发修改、删除与编辑冲突、并发重排会保留本地内容并报错，不猜测用户意图。

修订提交失败和本地有未保存修改时的刷新失败，由会话通知端口按文档和操作保留。刷新成功（含快照未变）或提交新基线后撤下刷新错误，正文提交成功也撤下该文档的保存错误。普通保存不会代替修订决策，只有修订提交成功才撤下决策失败。没有本地修改的刷新失败按普通报错计时。打开和普通保存由工作区的文档处理器提示。

正文在别处更新时（Agent、CLI 或另一个入口写入），用户可能正在打字，重装后要能接着打：

- 选区按所在根块接回（`functions/rootBlockPositions.ts`）；根块被远端删除时，落到前面最近一个仍在的根块末尾。修订显示会改变块内位置，显示完成后再对准一次。
- 重装前正文有焦点就还回去；焦点在别处（提示框、对话输入框）时不抢。显示修订会临时锁定编辑，锁定造成的失焦同样归还；没有待显示的修订就不锁定。
- 大文档沿用重装前已装入的段落，不从文首重新装入，否则视口和光标所在的段落会退回占位，滚动位置跳走，输入也落不进正文。

重装会清空撤销历史。

普通自动保存不重置光标或撤销历史。保存期间的新输入继续保留为 dirty；外层 file-manager 不得在 handler 返回成功后无条件清除 dirty。离开文档要求所有本地输入已经落库。

## 提交合同

保存、块决策、全部决策和行内部分决策统一使用 `workspace:commit-markdown-revision`。请求与响应由 `@app/schemas` 校验，正文结构由生产 Markdown/Editor schema 校验。正文版本与 Pending revision 同时作为并发校验条件，防止对旧显示执行新提议。

决策期间暂时停用输入，提交完成后恢复；提交失败保留草稿和 Pending。读取或提交失败抛出 `DocumentOperationFailedError`：`message` 是后端原文，只供日志；后端给出用户可读原因（`userMessage`，如正文损坏、正文里有无法保存的引用）时随错误带出，打开与保存入口优先显示它。后端已提交但前端装载失败时，前端不得标记 clean 或把旧视图再次写回。后续刷新必须先解决草稿冲突。数据库提交后的恢复使用正式文档历史，不能靠扫描 mark 重建 Pending。

## 阅读位置

切换标签后回来，回到离开时看的位置和选区。文档外壳按文档 ID 挂载，每次切回来都是新编辑器，所以位置按文档 ID 记在内存里（`store/readingPositions.ts`），窗口关闭即丢，不持久化。

- 关闭会话时记：切换文档先保存并关闭旧会话、再换外壳，这时旧编辑器还在屏幕上，记下视口顶端落在哪个根块、块内偏移多少像素，以及选区（按根块 ID + 块内偏移）。外壳被收起、量不出视口时不记，沿用上一次的位置。
- 长文切回时把上次视口顶端的根块 ID 交给虚拟化规划首批正文，避免先装文首再替换。未记录或目标已删除时从文首装入。同一会话刷新仍沿用已装入窗口。
- 打开流程装好正文后恢复：按根块 ID 找回，离开期间前面多了或少了内容也不偏；大文档的目标块可能还是占位，先经 RenderVirtualization 握手装好再滚动。恢复完成打开流程才返回，调用方随后的跳转（例如点小节引用）不会被晚到的恢复盖掉。块已不在时不恢复。
- 首开聚焦在编辑器创建后延时执行，可能晚于恢复；恢复会标记编辑器，晚到的首开聚焦只交还焦点，不把光标拉回开头（见 Editor README 的 `core/initialFocusPolicy.js`）。

## 修改地图

- `definitions/`：会话状态合同。
- `store/`：Editor 与会话绑定、快照状态更新。
- `orchestration/`：打开、刷新、保存、提交和关闭流程。
- Editor 域 `functions/rebaseEditorDocument.ts`：可测试的文档合并规则，同时供 Revision 投影还原使用。
- `functions/readingBlockPoint.ts`、`orchestration/readingPosition.ts`、`store/readingPositions.ts`：阅读位置的换算、记录与恢复。
- `__tests__/markdownDocumentSession.test.ts`：真实 Tiptap/ProseMirror 的生命周期与并发回归。
- `__tests__/readingPosition.test.ts`：切走再回来、期间前面插入内容、首开聚焦晚到、外壳收起。

HTML 原位源码尚未提交时正文可能是 clean。`flushMarkdownSourceDraft` 在手动保存、调用 Agent、切换文档和关闭前由 Markdown handler 调用，等待当前草稿按正式解析流程落入编辑器正文。失败返回 false，阻止离开，草稿仍可复制或放弃。自动保存只处理正文，不打断正在输入的源码。
