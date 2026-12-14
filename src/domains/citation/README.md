# Citation domain

Citation domain 管理跨 producer 的公共引用规则：Conversation 内的 6 位 ref 分配、同一 turn 内
`citations[].index` 的连续生产顺序，以及来源身份与正文引用的接纳。文档 Citation 的 Agent 阅读投影由
[`features/document-read/README.md`](./features/document-read/README.md) 维护。

## 边界

- Knowledge、Web 等 producer 只提交已规范化的稳定来源锚点；Citation domain 统一来源身份、6 位 ref
  候选规则和批量分配编排；
- Conversation 是 ref 唯一性边界。Host 使用原子 claim store 持久化
  `(conversationId, sourceIdentity) -> ref`，同来源复用，同 ref 不得被不同来源占用；
- `research.instanceId`、turn、单次工具调用和单个结果列表都不是 ref 唯一性边界；producer 不读取历史、
  不维护局部 `used Set`，也不直接访问 SQLite；
- 文档只保存已经接纳的 canonical `ref`，不得从界面编号 `[1]` 反向猜测；
- Knowledge 文档引用的稳定来源锚点是 `docId + blockId`，`kbId` 用于定位知识库；
- CitationNode 持久化的 title/snippet 是引用发生时的文档快照，不能依赖原 conversation 长期存在；
- Workspace 文件目录路径不是 Citation 身份；移动/重命名只改变 tree 属性，持久化的 docId/blockId 与
  引用快照保持不变；
- Editor `CitationNode` 的 ref 属于文档自身持久化快照。`read_file` 只在出站投影中把它映射成当前
  Conversation 的别名，不回写文档，因此移动文件或脱离原 Conversation 后仍能查看原始引用；
- 已有文档写入必须按“会话别名 → 稳定来源 → 文档 ref”转换；局部写入 scope 保留文档快照、
  基线占位与当前别名的对应关系，不修改 Conversation claim，也不提供跨会话旧 ref fallback；
- Citation domain 不读取 Knowledge 文档、Web 页面或 Evidence bundle；
- `index` 是生产顺序，不是引用身份，也不是 Renderer 最终展示编号；
- Linnkit 只保存和回放通用 `RuntimeEvent`，不解释 `data.citations`；
- Linnya host 在 citation producer 执行前读取当前 working history，并把本 turn 已产生的
  citation 数量绑定到本次工具上下文。同一并行组（Linnkit 0.48 可并行工具）的调用读到同一份历史，
  可能得到重叠的 `index`；这不影响引用身份，身份始终是会话内唯一的 `ref`。
- Conversation 中的 `ref` 是有作用域的短别名：当前 scope 精确命中优先，跨 scope 仅在所有候选指向
  同一稳定来源时解析；冲突或缺失必须 unresolved，禁止跨 Conversation fallback。
- 可见 Conversation message 必须携带正文实际使用的 citation dependency snapshot；该 snapshot 是
  可重建 read model，不是新的 Citation SoT。

## 代码位置

- `features/sequence/functions/computeTurnCitationOffset.ts`：从已接纳事件计算本 turn offset；
- `features/sequence/orchestration/citationSequenceContext.ts`：工具执行期的窄绑定；
- `features/reference/`：候选生成、原子批量分配编排与 allocator ToolContext 窄绑定；
- `shared/definitions/citationSourceAnchor.ts`：Knowledge/Web 的最小稳定来源锚点；
- `copyCitationSequence` / `copyCitationRefAllocator` / `copyCitationSourceResolver`：App Host 派生 ToolContext 时显式迁移 WeakMap 绑定，禁止通过对象展开丢失 admission；
- `app-hosts/linnya/adapters/tools/citationSequenceToolContextDecorator.ts`：host 与 Linnkit
  conversation view 的适配点。
- `app-hosts/linnya/adapters/tools/citationRefAllocatorToolContextDecorator.ts`：把当前 Conversation 与 Host
  claim store 适配成 producer 可消费的窄 allocator port；
- `app-hosts/linnya/adapters/persistence/citation-ref-claims/`：SQLite 原子 claim store，不拥有候选算法；
- `packages/schemas/src/citation.ts`：跨进程、持久化与工具协议复用的唯一 `CitationRefSchema`；
- `features/reference/functions/citationRef.ts`：canonical ref admission、工具入参归一化与展示投影；
- `features/document-read/`：持久化 CitationNode 的 Agent 阅读接纳、正文 token、窗口选择、缺失 ref 时的
  文档局部投影、source appendix 与诊断，详细合同见该目录 README；
- `features/conversation-presentation/`：Conversation 工具输出 admission、scope workspace、来源冲突、
  message dependency closure 与完整性校验；
- `conversation-presentation.ts`：Host / Renderer 共用的 runtime-neutral 窄公开入口，禁止从内部文件深引；
- `markdown-reference.ts`：Host / Renderer 共用的浏览器安全 Markdown 引用语法入口；
- `features/source-resolution/`：跨来源 DTO、完整命中、来源锚点冲突规则与 resolver ToolContext 绑定；
- `features/snapshot-history/`：严格读取已退出 live 生产链的 Knowledge CitationSnapshot，只服务历史卡片恢复与下载；
- `src/domains/markdown/features/document-write/`：Markdown 将本 domain 已接纳的来源投影成 CitationNode；Citation 不反向依赖 Markdown。

Markdown 文档写入同时支持两种作者输入：canonical `[@ref]` 和标准 Markdown 链接
`[标题](https://...)`。后者只有在 URL 命中当前 working history 中已由 Web producer 接纳的来源时，
才会由 Markdown document-write 转换为 CitationNode；未命中的链接保留为普通链接，不代表来源已读取或已验证。
通用 `write_file/edit_file` 不承担这项领域判断。

文档读取投影已经进入 live `read_file` 的普通 VFS text 与结构化 DocumentView。只有这两个正文入口
可以把 canonical `[@ref]` 连同同窗口来源事实交给 Agent；`grep` 与 pending diff 会遮罩 ref，不能成为
旁路 citation producer。禁止把 Evidence 文本拼进 Workspace reader，或让 Deep Research 建立私有
citation read 分支。

文档写入不得把解析失败的 canonical `[@ref]` 当普通文本落库。Knowledge 引用必须接纳
`docId + blockId`，Web 引用必须接纳 HTTP(S) canonical URL；同一 ref 指向不同锚点时必须
fail-fast。同锚点有多个快照时，Host resolver 按“当前 owner 输出优先、Evidence fallback 在后”的
顺序提供候选，Citation domain 统一接纳并保留第一条。

新增 URL 来源的 Markdown 链接接纳只查询当前 working history，不通过 URL 反向创建 Evidence 或伪造来源；
未命中的 URL 不阻断通用 Markdown 写入。

已有文档的来源以该文档当前完整快照为准，恢复被 Pending 隐藏的基线来源时可复用原 ref 和完整快照；
这属于文档输入 scope，不是 resolver 历史回退。新来源仍经当前 working history 接纳。Markdown
编译按来源身份避让文档已占用 ref，canonical token 与 URL 链接使用同一文档分配结果。

当前 `write_file/edit_file` 已通过 platform ToolContext decorator 取得 Host resolver；Markdown
document-write 只负责把接纳结果投影为 CitationNode。完整但非法的 citation-like token（包括合法/非法 ref
混写）会整体失败；fenced/inline code 中的示例保持普通代码语义。
拒绝反馈区分非法语法与合法外观但来源未命中：前者要求复制来源工具或 `read_file` Citation Sources
返回的完整六位 `[@ref]`，明确 Result 序号、来源简称和内容安全边界 ID 不能代替 ref；
后者要求在当前 Conversation 重读原来源或带引用的 Workspace 文档。错误不猜测或补齐 ref，
也不提供可被误抄为真实来源的虚构别名。

插件通过 `@plugin/backend/citationSourceRuntime` 获取同一 Host resolver 的窄投影。插件只能看到已接纳的
Knowledge/Web 来源 DTO，不读取 Linnkit history、CitationSnapshot、Evidence bundle 或磁盘布局。

CitationSnapshot 不是 live Citation source，也没有 Agent 工具。Host 历史 API 必须通过
Citation domain 公开 reader 传入明确的 `conversationId / instanceId / bundleId`，不得让
domain 解析 ToolContext 或恢复 `citation_snapshot://` live 寻址。

文档读取只投影持久化快照，不进行隐式 Knowledge/Web 实时访问。Agent appendix 必须标明
`snapshot_status=persisted source_status=not_checked`；“未检查”不等于“可用”或“不可用”。若未来需要
实时来源状态，只能由来源 owner 通过窄 port 提供，不能让 Citation/Workspace 猜测。

Web 保持页面级来源身份，不强制作者提交段落引语或页级锚点。持久化摘录是引用时的来源快照，
没有自动证明正文论断得到支持；页码、表号等作者说明仍写在 token 外。`read_file` 保留窗口内有界快照，
不以减少返回量为由改成仅索引或恢复已退役的 `evidence_resolve`。

工具必须通过 `requireCitationSequenceOffset` 和 `requireCitationRefAllocator` 读取 Host 绑定。直接实例化
Citation producer 时，调用方也必须显式绑定；缺少 admission 属于配置错误，禁止默认为 `0`、退回局部哈希
或扫描 Conversation history。

allocator 对一批来源执行一次短事务。每个新来源通常只做两次索引查询和一次插入；只有真实 6 位候选碰撞
才递增 salt，最多尝试 20 次。复杂度随本次来源数线性增长，不随 Conversation 历史长度增长。

`[@XXXXXX]` 的 Markdown 正文语法只由 document-read feature 解析；Evidence 只保存和解析已经
canonicalize 的裸 ref，不拥有 ref 正则、展示格式或 Markdown 抽取函数。插件若需要接纳工具入参，
只能通过 Citation public contract 使用 `normalizeCitationRef`，不能复制字符集。

Conversation Host 在 durable projection 写入与全量 rebuild 时，把 owner-admitted main/child citation facts
规范化到可重建索引。窗口只按可见正文 ref 查询候选，再通过本 domain 的 workspace 规则按 message 发生时点
裁剪 dependency sidecar。未来 tool fact 不得反向改变历史消息；同一来源重复接纳时保留首次快照。索引属于
Host read model，不能让 Citation domain 读取 SQLite，也不能成为第二套业务真相。

## Conversation 展示链路

Conversation 中的引用从 producer 到 Host durable window、live/Subrun 投影，再到 hover、复制和 Editor 转换，统一经过本 domain 的 conversation-presentation 公共入口：

接纳后的唯一跨端来源合同是 `ConversationCitation`，不是搜索工具的 `SearchResultCitation`。
Web producer 的单个 `author/siteName` 只在接纳边界转换为 `authors/containerTitle`；
`read_file` 已取得的完整作者数组、刊名、日期和 Knowledge `kbId` 必须原样保留。
展示可以只显示首作者，但 Host 写入 resolver、消息 dependency snapshot、富复制与另存
均消费完整来源，不从展示标签恢复元数据、不拆分作者字符串，也不跨版本拼接缺失字段。
摘录仍使用本次读取实际交付的有界 snippet，不借元数据保真绕过阅读预算。

```text
Knowledge / Web / Workspace citation producer
  → Citation ref allocator + Host atomic claim store
  → owner strict schema admission
  → Citation conversation-presentation
      ├─ Renderer live / Subrun detached workspace
      └─ Host durable citation fact index
  → message dependency snapshot
  → hover / clipboard / export / Editor CitationNode
```

### Live 与 Subrun

`MessageProjectionState` 为当前 Conversation 持有独享 citation workspace。成功 tool output 必须先通过 producer schema，再在 detached `Map` 上注册；冲突时整次投影失败，已提交 workspace 不变。answer/thought 正文只从该 workspace 生成实际使用 ref 的 dependency snapshot。

Subrun 使用自己的 detached workspace，不与主会话或其它 Subrun 共用容器。child tool output、thought、answer 与 citation snapshot 在同一次 admission 中原子替换；任一步失败都不能发布半份消息或引用状态。页面切换、截断或 runtime 重建只能从已提交 canonical tool message 与 subrun trace 恢复，禁止从 UI 组件或旧 snapshot 反推来源。

### Durable window

消息窗口可能把答案与 producer tool row 分到不同分页，因此 Host 在 durable projection 和全量 rebuild 时维护可重建的 `conversation_ui_citation_facts`：

1. main 与 child tool output 通过同一 producer admission 写入索引；
2. 只为当前可见正文中的 ref 查询候选，并按消息发生时点裁剪；
3. 通过 `citation_dependencies[message_id]` 与同一 message revision 返回；
4. Renderer 在 window store 前同时校验 message、snapshot 和正文 ref 的完整闭包；
5. truncate、run 删除与 Conversation 删除同步清理派生索引。

索引和 sidecar 都是可重建 read model，不是 Citation SoT，也不能回写工具结果。未来 tool fact 不得反向改变历史消息，同一稳定来源重复出现时保留首次接纳快照。

### UI 与 Editor

Conversation Markdown renderer 只从当前 message 的 dependency snapshot 解析 canonical `[@ref]`，不得访问全局 registry 或扫描其它 turn。popover、复制和另存为文档消费同一 snapshot；引用离开 Conversation 时必须转换为 Editor `CitationNode`，保留稳定来源身份与引用发生时的快照，不能只复制展示编号。

Editor 文档被 `read_file` 带入新 Conversation 时，只在出站投影中将原文档 ref 映射为新 Conversation 的别名，不回写原文档。这样文件移动和脱离原 Conversation 后仍能查看引用，也不会把旧 Conversation 的局部 ref 直接注入新 scope。

### 变更检查

修改 Conversation 引用链路时至少确认：

1. producer 的正式 schema、observation 与 citations 来自同一事实；
2. live、durable window 与 Subrun 复用同一 admission 和来源冲突规则；
3. 所有 citation-bearing message 都携带完整 snapshot 或明确 unresolved refs；
4. producer row 位于窗外时，hover、copy 与 export 仍只依赖消息 snapshot；
5. projection 失败不发布半份 message/citation 状态；
6. runtime 重建只恢复已提交事实；
7. snapshot 只包含正文实际使用的 refs；
8. 日志不打印 snippet、正文、完整 tool output 或无必要 URL。

Renderer 投影入口见 [Message Projection README](../../../apps/renderer/domains/conversation/services/messageProjection/README.md)，全链路窗口和 Subrun 约束见 [Conversation read model](../../../docs/conversation-platform/06-read-model.md) 与 [Conversation Subruns](../../../docs/conversation-platform/10-subruns.md)。

## Web 原文件来源

Web 在限额内取得 PDF/CSV/XLSX 后仍按 canonical URL 分配 ref。Citation 的 snippet 保存明确标注的文件身份说明（取得时间、大小和 SHA-256），不伪装成原文摘录；结构化取得事实由 Web 工具回执拥有。页码由正文表述，不自动认证。Markdown 持久化同一来源快照，不依赖会话工作副本永久存在；ref 是来源 URL 身份，不是文件版本号。

`normalizeCitationWebUrl` 是 Web producer 与 Markdown 链接水合共用的 URL 身份归一规则：普通页内锚点（`#section`、`#:~:text=...`、空 `#`）以及 SPA 根壳碎片（`#/`、`#!/`）在规范化时剥离并复用原网页 ref；以 `#/...`、`#!/...` 表示的非空 SPA hash 路由视为独立页面身份保留（规范化末尾斜杠、剥离二级子锚点与内部追踪查询参数），防止同站不同 SPA 路由页在缓存与引用中串页。

主查询串与 SPA 路由查询串按相同规则过滤追踪参数。只解码参数名用于识别；查询串取 URL 解析器的结果，中文和空格按标准百分号编码，同一地址的中文写法与编码写法得到同一身份，其余字段的顺序、重复项和写法保留。`flag` 与 `flag=`、`a%20b` 与 `a+b` 可能由服务端或路由解释为不同内容，不能合并正文缓存或来源。历史引用沿用已保存的 URL 和 ref，新读取可能为旧规则曾合并的写法分配不同 ref。
