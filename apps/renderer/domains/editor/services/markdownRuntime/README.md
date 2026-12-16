# Markdown Runtime

`apps/renderer/domains/editor/services/markdownRuntime/` 是 renderer 侧 Workspace Markdown 的统一语义运行时入口。

本运行时服务 rootBlock 文档、Revision、导入与流式写入。独立文件编辑不持有 Workspace 块身份，
通过 `text-file.ts` 的标准 Tiptap schema 与官方 Markdown 扩展读写文件正文，边界见
[Editor README](../../README.md#独立文件编辑)；不能把独立文件的解析结果写入 Workspace 持久化。

它的目标很明确：

- 让编辑器内所有“程序性消费 Markdown”的路径共享同一套语义来源
- 把 `Markdown -> BlockEvent -> inline projection / doc JSON / table rows` 这条链路收敛到一个目录
- 让 `Revision pending`、`autocomplete`、`paste`、`import`、`streaming` 尽量不再各自维护私有解释器

当前这条链路已经完成了“当前范围内”的统一收口：

- Markdown 语义源已统一到 WASM `BlockEvent`
- inline projection / table cell materialization 已统一
- pending 执行层已统一到 shared planner / execution plan
- **唯一保留的显式特例**：`table block` 的 replace/history 仍然是 schema 级执行语义特例

因此本文档描述的是**当前已落地现状**，不是未来方案草案，也不把“零特例”当成现状。

当前 Markdown 架构以这份 README、`features/Revision/README.md` 和后端 `src/domains/markdown/README.md` 为唯一现状说明。

## 设计原则

- 唯一语义源：Markdown 语义以 WASM parser 的 `BlockEvent` 为准
- 单向分层：`parser -> projection/materializer -> 调用方`，上层不反向依赖调用方细节
- 低耦合：runtime 不直接依赖 `Revision`、`Autocomplete`、`Paste` 的业务状态，只输出通用结果
- 可扩展：新增 Markdown 语义时，优先扩展 runtime，而不是在调用方写分支
- 无隐式初始化：纯转换能力不应强制触发 WASM 初始化副作用

## 目录结构

```text
apps/renderer/domains/editor/services/markdownRuntime/
├─ parser.ts             # Markdown -> BlockEvent[]，惰性加载 renderer 侧 WASM 服务
├─ inlineProjection.ts   # BlockEvent/structured_content -> inline projection / TextSpan
├─ materializer.ts       # BlockEvent -> doc JSON / rootBlock / table row materialization
├─ types.ts              # runtime 共享类型
├─ index.ts              # facade 导出入口
└─ *.spec.ts             # runtime 单元测试
```

## 三层结构

### 1. Parser 层

文件：[parser.ts](./parser.ts)

职责：

- 接收标准 Markdown 字符串
- 惰性调用 `shared/services/markdownService`
- 返回统一的 `BlockEventLike[]`

约束：

- 这里不做 editor schema 逻辑
- 这里不做 pending / diff / revision 逻辑
- HTML comment materialization 只消费共享 Annotation 创建合同；file-style 规划把普通 comment 保持为无身份 draft，不能在 parser 内用随机 ID 或当前时间制造业务事实
- 这里不缓存业务态，只负责解析

注意：

- `parseMarkdownToBlockEvents()` 使用动态 `import()`，目的是避免“只想使用 materializer / projection，却意外触发 WASM 初始化”
- 如果未来新增运行环境，优先替换 parser adapter，不要把环境分支散落到 projection/materializer

### 2. Inline Projection 层

文件：[inlineProjection.ts](./inlineProjection.ts)

职责：

- 把 `structured_content` 解释成结构化 inline fragments
- 产出统一的 `MarkdownInlineProjection`
- 为 `Revision` / `RichDiff` 提供可消费的 `TextSpan[]`
- 保留 `inlineLatex`、`hardBreak` 等 non-text inline 语义
- `inlineLatex` 与文字一样携带外层 marks：fragments 保留完整格式，diff spans 保留其支持的格式，物化时传入 schema；不能只保留公式源码而清空粗体等呈现

当前协议：

- `text`
- `hardBreak`
- `inlineLatex`
- span marks 只向下游投影不带属性的 `bold / italic / strike / code`
- `link` 的 `href/title` 在 fragments 层保留完整 mark，并在 `TextSpan / RichDiff` 中通过独立的 `link` 字段透传，不混进 `MarkName`；textColor/textHighlight 仍由编辑保真恢复

这层的意义：

- 它把“Markdown 的 inline 语义”和“Revision/RichDiff 的消费协议”隔开了
- 调用方如果只关心 inline 结构，不需要关心完整 doc materialization

### 3. Materializer 层

文件：[materializer.ts](./materializer.ts)

职责：

- 把 `BlockEvent[]` 落成 editor schema 可消费的 doc JSON / rootBlock
- 统一 table 的 row/cell materialization
- 让 table 与普通块共享同一条 “structured_content -> projection -> node” 解释链

核心能力：

- `blockEventsToDocJson()`
- `blockEventToRootBlockNode()`
- `buildTableRowsFromInlineProjectionGrid()`
- `buildTableRowsFromTableModel()`

关键现状：

- table cell 不再由 pending 私自拼装 `tableRow/tableCell/tableCellContentBlock`
- pending table、普通导入、其他程序性 materialization 复用同一套 row/cell builder
- 完整 doc/rootBlock materialization 会把 fragments 中的 `link` 物化为正式 `link` mark，并保留 `href/title`；生产 Editor 通过 `marks/Link.ts` 消费同一合同
- table 仍然保留 block 级 replace/history 语义特例，但这已经是执行层问题，不再是 materialization 分叉
- `HorizontalRuleBlock` 物化为 `rootBlock -> horizontalRuleBlock`：完整文档与 Revision 单块路径走同一个分支（见下文 B''），它没有行内内容，从不进入 inline projection

## 统一调用链

### A. 普通块 pending / autocomplete / 程序性插入

```text
Markdown
-> parseMarkdownToBlockEvents()
-> blockEventToInlineProjection() / blockEventsToInlineProjection()
-> RichDiff / pending executor
-> editor nodes
```

### B. 文档导入 / 流式块渲染 / 结构化落块

```text
Markdown
-> parseMarkdownToBlockEvents()
-> blockEventsToDocJson()
-> ProseMirror doc JSON / rootBlock
```

### B'. 图表围栏（`linnya-chart`）

parser 把围栏输出为完整 `CodeBlock` 事件；`chartEvent.ts` 是 renderer 侧识别与准入的唯一入口（`isChartBlockEvent` / `admitChartBlockEvent`，
内部调用 `@app/schemas` 的同一个 `admitMarkdownChartFenceBody`，与后端 `blockEventToDocJson` 判断一致）。

- `blockEventsToDocJson` / `blockEventsToRootBlockNodes` 把合法图表物化为 `chartBlock`；无效围栏抛出 `MarkdownChartSpecInvalidError`，整批不落地。
  `invalidChartAsCode` 只由用户在“作为普通代码插入”中显式选择，无效内容以 `json` 代码块保存，不保留专属语言。
- 粘贴（`PlainTextMarkdownHandler`）、流式落块（`queueProcessor`）与 Revision 的图表计划都经过这里，不再各自把专属语言映射成 `codeBlock`。
- `blockEventsToRootBlockNodes` 一次物化整批事件：要么全部成功，要么全部失败，诊断里的图表序号覆盖整批输入。

### B''. 水平分割线

parser 输出的 `HorizontalRuleBlock` 事件没有 `structured_content`，materializer 把它直接物化为 `rootBlock -> horizontalRuleBlock`：

- 完整文档导入走 `blockEventsToDocJson`，粘贴走 `blockEventsToRootBlockNodes`；Revision 的 pending 单块路径同样调用 `blockEventsToRootBlockNodes([event], schema)` 并只取内容块，因此得到同一份结构。
- 它不能经过 inline projection：投影结果为空，会逼调用方退回纯文本或空段落。pending 分类器因此在投影之前把单个 `HorizontalRuleBlock` 分流为整块（`atomic-block`），不是 `unsupported-single-block`。
- Schema 无法表达时 materializer 显式抛错，不降级成空 `baseBlock`。

独立 `LatexBlock` 同样在行内投影前归为 `atomic-block`，由这里物化为 `rootBlock -> latexBlock`。
Revision 与分割线共用原子块应用器和投影账本，源码相同不替换；缺少 `latexBlock` schema 时明确失败。
行内 `inlineLatex` 的 diff 单元保持不变。

Pending 的分类结果是正式合同：多块与未知类型不能用正则猜成段落，也不能只消费第一块。
Revision 将它们标为投影失败并保留原始基线；Backend 写入和接受共用正式单 rootBlock 导入准入。

### C. 表格

```text
Markdown / TableBlock.attrs
-> structured_content
-> inline projection
-> buildTableRowsFromInlineProjectionGrid()
-> tableRow/tableCell/tableCellContentBlock
```

## 与其他模块的关系

### Revision

相关文件：

- [Revision README](../../features/Revision/README.md)
- [pendingMarkdownRuntime.ts](../../features/Revision/utils/pending/pendingMarkdownRuntime.ts)

现状：

- `Revision pending` 不再维护私有 Markdown 解释器
- pending 通过 runtime 消费 canonical block / inline projection / table materialization
- `inlineLatex`、`hardBreak`、table cell materialization 已在这条链路统一
- 水平分割线由 materializer 物化，Revision 只取内容块做整块替换/删除登记，不再拼装节点

边界：

- `Revision` 负责 diff、accept/reject、history、batch planner
- `markdownRuntime` 不负责 pending 的事务编排或 revision 业务状态

### markdownConversion

相关文件：

- [markdownConversion/index.ts](../markdownConversion/index.ts)

现状：

- `markdownConversion` 仍是更高层的导入/导出 facade
- `markdownRuntime` 是它的低层语义支撑之一
- 新增 Markdown 语义时，应先考虑 runtime 能否表达，再决定是否更新 conversion facade

### Input Rules

现状：

- input rules 仍然存在
- 但它们只负责“用户键入时的即时体验”
- 它们不是 Markdown 语义唯一事实源

规则：

- 不要再把 input rules 当成程序性插入的事实解释器
- 如果某种 Markdown 只在 input rules 生效，而 runtime 不支持，那不算当前架构上的“统一支持”

## 前端如何工作

可以把 renderer 侧 Markdown 处理理解为两类：

### 1. 解释 Markdown 语义

这部分已经收口到 runtime：

- `Markdown -> BlockEvent`
- `structured_content -> inline projection`
- `BlockEvent -> doc JSON`
- `table model -> row/cell nodes`

### 2. 执行业务动作

这部分仍由各 feature 自己负责：

- pending apply
- RichDiff
- accept/reject
- streaming 增量策略
- paste 的 editor command 编排

这两类职责现在是分开的。前者由 runtime 统一，后者按 feature 保留。

## 当前状态边界

当前 renderer 侧应这样理解：

- **已统一**
  - `Markdown -> BlockEvent`
  - `structured_content -> inline projection`
  - table cell row/materialization
  - 水平分割线：完整文档与 pending 单块同一份物化结果
  - pending 普通块 / autocomplete / paste / streaming 的主语义来源
- **未承诺完全无特例**
  - `table block` 的 replace/history 仍是 schema 级特例
  - `TextSpan` / `RichDiff` 仍是 Revision 消费协议，不是完整 Markdown AST
- **明确不是问题**
  - input rules 继续存在，不影响 runtime 已经成为程序性路径的语义事实源

## 扩展指南

### 新增一种 inline 语义

例如未来要支持新的 inline atom / richer mark：

1. 先扩 `types.ts`
2. 再扩 `inlineProjection.ts` 的 fragment 解释
3. 若需要可被 editor 落节点，再扩 `materializer.ts`
4. 若需要进入 `Revision/RichDiff`，再扩对应协议层

不要直接在 `Revision` 或 `Autocomplete` 里私下解析 Markdown。

### 新增一种 block 语义

1. 确认 WASM `BlockEvent` 是否已有稳定表达
2. 在 `materializer.ts` 增加 block-level materialization
3. 若该块需要 pending 特殊执行语义，再在 pending execution plan 层扩展

不要先在 pending 里加专用 block parser，再回来补 runtime。

### 新增 table cell 语义

优先扩 shared projection/materializer：

- `structured_contentToInlineProjection()`
- `buildTableRowsFromInlineProjectionGrid()`

不要重新手工拼 table cell JSON。

## 注意事项

- `markdownRuntime` 的“统一”指语义源统一，不等于所有 feature 共享同一个事务执行器
- `TextSpan` 不是完整 Markdown inline AST，它是 Revision/RichDiff 的消费协议
- `link` 已能在完整文档 materialization、生产 Editor 装载、Markdown 导出以及 `TextSpan/RichDiff` 的逐块行内 diff 中保留 `href/title`
- `table block` 的 replace/history 仍然是 schema 级特例；这正是当前口径下唯一保留的显式执行层特例
- parser 层必须保持惰性加载，避免纯转换能力被 WASM 初始化副作用污染

## 何时更新本文档

出现以下变化时，必须更新本文档：

- 新增或删除 runtime facade
- 新增 Markdown inline/block 语义
- table materialization 路径发生结构性变化
- runtime 与 `Revision` / `markdownConversion` 的边界发生变化

## 相关文档

- [Editor README](../../README.md)
- [Revision README](../../features/Revision/README.md)
- [Markdown domain README](../../../../../../src/domains/markdown/README.md)

## 图片准入与物化

共享 `@app/schemas` 图片合同识别独立 `ImageBlock`，混排图片在任何行内投影入口均明确失败。物化必须传入当前文档的 `imageSources` 快照；`conversation:/` 只能在 Host 文件写入流程中完成资产接管。图片不得回退成文本或静默略过。同文档纯文本 Markdown 粘贴使用 `collectEditorImageSources` 和 `copyImages`，为每次出现分配独立身份；非法图片使整次粘贴保持原样并显示错误。

Revision 使用原子图片计划，消费 Pending 自持的来源快照；预览不写持久化正文，不进入文本 diff。损坏的单条快照报告失败，不阻断其他修订。普通代码块和行内公式保持原语义，块公式统一通过 `$$` 往返。

旧 Renderer 流式队列没有 Host 资产接管，收到独立或混排图片时明确拒绝当前批次并报告 `MARKDOWN_IMAGE_INVALID`；此前已提交的流式批次不回滚。Agent 插图使用完整文件写入入口，同文档复制可使用图片粘贴入口。不能把流式批次边界误认为完整文件事务。
