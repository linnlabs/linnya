# 文档历史

Core 拥有统一的历史选择、保留规则与文档类型分发；不读取插件版本载荷，不执行插件表的删除。
公共身份合同在 `@app/schemas` 的 `document-history`，包含 versionId、严格递增的 order、实际提交时间、isCurrent。
非空查询按 order 降序且以唯一 current 开头；数字允许有空洞。时间不作为版本身份。

## 展示与物理保留

两者是独立规则，不能用 UI 返回的几条版本执行数据库删除。

| 用途 | 规则 |
| --- | --- |
| 默认列表 | 最近五条，及当前成功版本约 30 分钟、2 小时、1 天前的最新版本；去重后最多八条 |
| 展开更早 | 额外提供约 7 天、30 天前的版本；最多两条 |
| 物理保留 | 最近五条＋最近两小时每五分钟一条＋两小时至两天每小时一条＋两天至三十天每天一条＋更早最新一条＋最早一条 |

物理规则同时保留当次列表选中的版本。时间桶固定按 UTC 对齐，桶内按提交顺序选择最新版本。
调用方可选传入字节预算与各版本实际占用。启用预算后，从最旧的非最近版本开始移除，最近五个仍强保留；
超出预算的剩余字节通过 `overBudgetBytes` 返回。未传预算时沿用原有最早版本与时间桶规则。
字节统计由文档类型 owner 负责，历史共享资产只计一次，缺失或无效统计会拒绝计划，不能当成零字节。
所有时间距离以当前成功版本为基准，长时间未编辑不会因打开列表而移动锚点。
打开窗口不建立保留租约；后台继续保存时，先前返回的列表快照可能过期。恢复仍以版本身份和 current 校验，
目标已清理则返回 version_not_found，不从前端预览数据重建一个冒充的历史版本。
锚点选择不晚于目标时刻的最新实际时间，时间相同以提交顺序决定；UI 必须显示真实时间。
这是一组 V1 工程默认值，不是对用户偏好的统计结论。保留数量受时间桶约束，不是十条。

纯函数接受已由 DocumentVersionListSchema 验证的快照。插件合并 current、draft base 等结构依赖，
先验证链元数据以及本次要重链的差分和锚点，再在事务内重新核对 current 并原子重链；未改动的载荷可在预览时验证，不把每次维护作为全库完整性扫描。Core 不了解 diff/checkpoint。
成功保存与后续维护分开，维护失败不能回滚保存。资产只能通过 Host ownership 合同释放，不能由插件删 Host 表或物理文件。

## 实施边界

后端通过内建 Markdown 能力与文档类型 hook 的可选 `history` 能力分发 `document-history:list/restore`。
面板 list 只返回选中的元数据；restore 携带 expectedCurrentVersionId，插件负责在编译前和提交事务中校验。
历史面板的恢复沿用 Host 绑定的用户身份。Slides 和 Canvas 在新版本提交事务内，把实际改前、改后的版本 ID 登记为一次文档更新。操作记录写入失败会回滚恢复；画布重试已提交的请求或恢复前后内容相同时不重复登记。
停用、缺失和版本冲突使用标准错误码，不能转发到其他文档类型或覆盖新版本。

插件通过 `@plugin/backend/documentHistory` 消费纯保留计划，通过 `@plugin/backend/documentAssetOwnership`
精确释放文档资产归属。Markdown 已迁移到统一规则和自己的 SQL 删除；原表名式 pruneVersionTable 已移除。
Header 的统一 More 菜单合并平台操作、历史入口和插件操作，不再单独渲染插件 More 按钮。
仅启用且贡献 `historyPreviewComponent` 的文档类型显示历史入口；停用或切换文档会卸载面板。
Core 面板管理列表、实际时间、恢复确认和冲突刷新，插件组件仅接收 documentId/versionId，负责只读内容。
恢复新建版本，恢复前的成功版本因此仍在最近五条内，可立即再次恢复；后续继续保存时也受保留规则约束。
版本摘要可携带 `restoredFrom`（来源版本身份和当时的提交时间）；列表主时间仍为本次恢复时间，另行标注“恢复自……”。
来源快照不参与排序、时间锚点或保留计算，也不要求来源永久保留；普通修改不继承标注。
面板与 Core CLI 通过 [Host 装配](../../app-hosts/linnya/adapters/document-history/createWorkspaceDocumentHistoryOperations.ts) 调用同一个 restore。面板带用户看到的版本身份；命令行按项目内路径定位，在完整的保留列表中精确选择 order，用同一快照的当前身份提交。不能恢复当前版，不能用列表下标或相邻版本代替已经清理的目标。命令行的执行者与写权限由命令桥绑定，不借用界面身份。

Slides 复用源码恢复；[Markdown](../markdown/README.md#整篇历史恢复) 支持恢复已提交正文，有待审修订时拒绝，仍不开放整篇历史 UI。要求真实编辑会话的类型（如画布）由原恢复入口拒绝没有会话的调用。

## 每一版是谁改的、改了什么

历史列表的每一行（`DocumentHistoryEntry`）在版本摘要上多两项，来源不同：

- **改了什么**（`change`）：文档类型在提交这一版时自己记下，放在版本摘要里。目前有新建共几页、改了/新增了/移动了哪几页与删了几页、
  不落在具体页的整体改动三种；`moved` 是后加的可选项，早先记录的版本没有。说明相对**提交当时的上一版**；历史清理后列表里相邻两版可能不再是提交时的父子，
  说明仍按提交时讲，界面不据此重算。早于记录的版本没有这一项。
- **谁改的**（`author`）：Host 按版本身份查[操作记录](../action-ledger/README.md)里登记到这一版（`afterRef`）的记录，
  合上对话标题后放进列表回应，文档类型不能提供。执行者种类、Agent 与子任务发起者的约定与项目概览一致；
  对话标题只给 Agent 运行，经命令行的改动落在工具会话里，不给标题。找不到这一版的操作记录时省略，界面只显示时间。
  装配在 [`document-version-authors`](../../app-hosts/linnya/application/document-version-authors/)，
  经 `createDocumentHistoryOperations` 的 `readVersionAuthors` 端口接入，本 domain 不直接依赖操作记录。

要让历史说得出“谁改的”，文档类型须在每个产生版本的提交事务里登记操作明细，`afterRef` 用版本身份：
Agent 写入与新建由 Host 文件工具经 `recordDocumentChange` 交给插件（见[文档类型](../../../docs/plugins/guides/05-document-types.md)），
插件界面里的人工编辑用界面请求的登记口，历史面板恢复用 restore 的登记口。Slides 已全部接入；Canvas 的界面编辑与恢复已接入。

## 跨类型版本 Diff 与纯文本投影

- **共享 Diff 内核与分发边界**：纯文本与 GNU unified line diff 内核位于 `@linnya/text-diff-core`（[Text Diff Core](../../../packages/text-diff-core/README.md)），内置 `2 MiB` / `40,000` 行输入预算、超时控制与可区分的 `\ No newline at end of file` / 换行归一化策略；Core 只拥有策略解析、统一报告包装（`@app/schemas/document-version-diff`）与字节预算，不读取任何文档私有存储或增量编解码格式。
- **独立 capability 合同**：`DocumentTypeBackendHook.versionDiff`（`DocumentVersionDiffCapability`，见 `@plugin/backend/documentVersionDiff`）与历史面板 `history` 正交，绝不改变 `DocumentVersionSummarySchema`。所有文档类型在单次事务或并发安全作用域内完成“列全量保留版本 -> 选定 `from`/`to` -> 投影两版文本”，并用专用 `DocumentVersionDiffError` 区分未实现、无可比较前序版本、版本已清理/越界/损坏与预算超限。
- **已接入文档类型**：
  - **Markdown（内建）**：只读比较 `document_versions` 已提交块投影与 JSON，保留 `pending_revisions` 与历史隔离（通过 `hasPendingChanges` 显式提示而不混入未提交草稿）。
  - **Slides（插件）**：通过 `@plugin/backend/documentVersionDiff` 复用 `RevisionScope` 单作用域重建源码，`normalized` 剥离 authoring markers（如 `/*@slides-id:...*/`），`raw` 保留原始源码，并保留既有 `manualEdits` 摘要与旧 `linnya-slides history/diff` 退场。
  - **Canvas（插件）**：复用反向增量/锚点重建快照，`order = sequence + 1`，在 `normalized` 与 `raw` 中均对创建/修改者做跨会话脱敏，详见 [Canvas](../../../packages/plugins/canvas/README.md)。

前端实现见 [历史面板](../../../apps/renderer/domains/document-history/README.md)，
Slides 存储与恢复见 [source history](../../../packages/plugins/slides/src/backend/features/presentationSourceHistory/README.md)。

相关 owner： [文档类型](../../../docs/plugins/guides/05-document-types.md)、
[数据库](../../../docs/plugins/guides/06-database.md)、[资产](../assets/README.md)。
