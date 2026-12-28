# Markdown 文档引用

`documentReference` 是行内 atom，只持久化 `documentId` 和独立的 `referenceId`。名称、类型、项目边界与路径不进入正文属性。Markdown 只通过数据库作用域的 `MarkdownDocumentReferencesPort` 请求投影、准入和反向索引；Workspace 路径和通用引用关系由 Host 组合，不在本域直接读其他领域表。

正文版本、未决修订和引用索引在同一 SQLite 事务内更新。baseline 与 pending 都仍可见，因此两者的引用共同参与索引；拒绝、接受、取消插入或 orphan 清理后立即收敛。恢复旧版本只允许实际持久化历史中相同 appearance/target 配对，不授予新引用跨项目权限，也不建立永久失效墓碑。

保存时正文已规范化，只在本次事务内复用同一份引用清单。规范 JSON 中没有文档引用类型时可排除正文引用，存在候选时仍逐节点检查属性和出现身份。即使正文清单为空，也要合并待审修订的引用并替换索引，清掉刚被删除的旧引用。

Agent 读取投影为当前名称和 `workspace:` 链接。VFS 的 `metadata.documentReferences` 与 DocumentView 的 `data.details.documentReferences` 提供同次读取的 sourceKey、bindings 和不可投影 appearance IDs；可信 Host 在实际投递到 conversation/run 时登记。没有可信读取时，替换已有标签正文明确返回 `reference_read_required`。读取后旧路径改名、移动或被新文档复用，后续写旧路径返回 `reference_path_changed`。异步图片、来源与 Markdown 准备结束后，在提交事务中再次检查路径和完整来源版本。

Pending 的 Markdown 是修订意图真源，`document_reference_bindings` 仅保存已经准入的稳定身份。读预览时复用正式 Node WASM parser、schema 和 bindings 恢复 atom，再投影当前标题/路径。接受修订按这份持久绑定恢复身份，绝不重新解析旧路径指向哪个文档。部分决策按实际剩余节点刷新绑定，已移除的 appearance 不继续占用索引；相同 Markdown 的多个提案块按 targetIndex 绑定，不复用 appearance。失效/越界 atom 无法无损投影成链接，因此全文替换明确拒绝，部分处理改用整块接受/拒绝；独立 UI 操作与保存原 canonical 节点不受影响。

“被引用”按处列出时，`readMarkdownBacklinkOccurrences` 读一篇 Markdown 来源里指向目标的每一处：引用索引给出的 referenceId 在基线正文里找到的是正式引用；只在 Pending 绑定里的按修订 Markdown 经同一 parser 与持久绑定恢复后取前后文，算待接受，跳转定位到修订所在的根块（插入的修订在基线里有占位块）。正式引用所在块有 Pending 且修订里没有它（包括删除）时标为待删除。`findMarkdownTextMentions` 只扫基线；所在块有 Pending 时这处不能直接设为引用，因为修订是整块替换，接受后会冲掉新建的引用。小节名取所在根块之前最近的标题（文档开头与文件名相同的标题不算一节）。规则本身在 `@linnya/markdown-document-core/reference-occurrences`。

`markdownDocumentReferences.integration.test.ts` 经过真实创建/写入 provider、SQLite、WASM、Pending 接受/拒绝、同路径替换与回滚验证完整链路。Renderer Revision 的真实 parser→projection→diff→节点物化用同一纯 JSON bindings 规则。

同 domain 的数据库 adapter 只从 `registry/markdownDocumentReferencesRegistry.ts` 取得已绑定端口。引用投影读取 Pending 时直接消费其公开纯规则 `functions/pendingRevisionApplyRules.ts`、`functions/admitPendingCitationHydration.ts` 和 definitions，不通过同时导出 SQLite persistence 的聚合入口。
