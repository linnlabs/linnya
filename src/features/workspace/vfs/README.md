# Workspace VFS

Workspace VFS 是项目节点树的路径投影和文档类型能力调度层。它不拥有文档正文，也不把 path 当作稳定身份：用户/Agent 使用 `workspace:/...` 表达当前地址，内部 inode `workspace:<workspace_node_id>` 表达稳定节点身份。

这里的 Workspace VFS 是历史协议名称，实际解析的是明确 `projectId` 中的文档树。物理数据根、项目身份和界面导航不能互相替代，见[术语与 owner](../README.md)。

主要入口：

- `listWorkspaceVfsNodes`：列出项目路径节点；
- `listWorkspaceProjectDocuments`：一次查询列出项目里全部可见文档和所在文件夹名，供项目概览使用；可见性与逐级列目录一致；
- `resolveWorkspaceVfsNode`：按 path 或 inode 解析；
- `readWorkspaceVfsNode`：调用对应文档类型的文本投影；
- `grepWorkspaceVfsSearchIndex`：维护并查询按 `project_id + inode` 记录覆盖范围的行级 FTS5 搜索索引。

## grep 的搜索范围与索引覆盖

指定单文件 path/inode 时，`searchWorkspaceVfsNodes` 直接搜索当前完整 VFS 文本投影（Markdown 包含 pending），不使用目录的前缀索引。目录搜索保持有界：节点遍历预算、每文件 120,000 字符、trigram 候选预算和命中输出上限分别限制工作量。无索引数据库的目录扫描使用同样的文件前缀预算；不因使用哪条执行路径而改变完整性声明。

`truncated=true` 表示搜索范围或命中输出未完整覆盖，包含文件尾部未索引、节点未遍历、读取失败、候选预算耗尽和未返回的匹配。零命中与完整性是两个独立事实；任何未搜范围都不能被解释为“全文不存在”。指定文件是越过目录前缀限制的继续入口，仍受 `max_results` 输出上限控制。

索引由三张可重建的表组成：`workspace_vfs_search_index_files` 按 project/inode 保存索引版本、节点版本、path、字符预算与实际截断事实，空文件也有覆盖记录；`workspace_vfs_search_index_lines` 只保存非空行的原文和行号；`workspace_vfs_search_index_fts` 是以行表为外部内容的 SQLite FTS5 trigram 索引（`detail=none`），由行表触发器同步，不复制正文。path 只存在覆盖记录里，改名或同项目移动只更新一行。

三字及以上的查询用 FTS5 MATCH 取同时含有全部三字组（最多 16 个）的候选行；不足三字时在范围内扫描行表，大小写不敏感时用 LIKE 加逐字大小写变体预筛，大小写敏感时用 `instr`。两条路径都只产生候选，是否命中、列号和大小写语义仍由 JS 字面量比较决定；FTS5 的 Unicode 大小写折叠与 JS `toLowerCase` 在个别字符（如土耳其语 İ）上可能不同。查询语法字符（引号、AND、`*` 等）按原文匹配，不会被 FTS5 解释。

新启动通过现有 SchemaProvider 幂等创建这些表。覆盖记录缺失、索引版本或字符预算改变时，即使 `updated_at` 未变也会重建；缓存命中保留真实 `truncated_files`。查询只接纳当前索引版本且本轮遍历过的节点，命中返回本轮遍历到的当前节点。异步正文读取在本次索引写入 savepoint 之外完成；每个文件以同步 SQLite savepoint 原子替换行、倒排项与覆盖记录，删除同样在 savepoint 内先删行再删覆盖记录，不会留下“有覆盖记录但没有行”的假新鲜索引。失败回滚并保留原始错误；旧完整索引保留且继续受版本检查约束，首次失败不留下半成品。savepoint 不提交调用方已有事务。覆盖记录 id 自增且不复用，遗留行不会被后来的文件认领。这些表是可重建索引，不改文档或历史工具结果。

索引 v1 是自建 trigram 表（每行每个三字组一条记录），体积约为正文的百倍以上；Host v68→v69 迁移删除了这些表，新索引在下一次目录 grep 时按需重建。2026-11 用开发库同一语料（8,902 个文件、约 120 万行、70MB 正文）实测，新索引共约 181MB，全量重建约 30 秒；三字以上的少见词查询为毫秒级，极常见三字组（如 `the`）因跨项目取候选再按项目过滤，约 26ms。

显式单文件扫描会重新生成该文件的完整投影，适合在已定位材料中找出处；目录索引仍负责控制批量索引体积。当前 VFS provider 本就先物化正文再进行字符截断，因此目录预算限制的是索引大小，不应宣称它是流式读取或底层内存上限。

节点改名或同项目移动后，索引会在下一次完整遍历/读取时更新 path。跨项目转移必须更严格：来源项目可能因 5000 节点预算截断而无法完成全量 stale cleanup，因此 `node-transfer` 在同一数据库事务内调用公开能力 `invalidateWorkspaceVfsSearchIndexNodes`，按受影响 workspace inode 删除来源覆盖记录与行，FTS5 倒排项由行表触发器同步撤回。目标项目在下一次 grep 时按新的 project/path 重建索引。

禁止事项：

- 不能在索引里把 path 提升为文档身份；
- 不能在来源项目保留跨项目转移后的可点击旧结果；
- VFS 不迁移或解释 Knowledge、Conversation、Todo、项目级资产关系；
- 新文档类型通过公开 document type hook 提供投影，VFS 不硬编码插件私有格式。

业务验证入口：`src/tools/workspace/grep/workspaceGrepCoverage.integration.test.ts`（真实 SQLite、正式 VFS/工具结果、当前写入投影、缓存及迁移）与 `node-transfer/__tests__/workspaceNodeTransfer.test.ts`（事务内跨项目失效）。

## 插件文档投影

插件通过 `workspaceDocumentProjection` 的窄 SDK 读取活动节点身份和 project 归属，在自己的表中统计或读取正文。节点更新时间仍由 Workspace 的 SQLite adapter 写入，并加入调用方已有事务；VFS 文本快照通过 node-text-snapshot 公开读写能力同步。禁止插件跨域 JOIN 或直接更新节点表。

`projection.ts` 的持久文档地址读取只使用节点行与父链，不装配 system views、格式注册表或正文 reader；独立只读 CLI 可通过公开 SDK 内联这条闭包。完整 listing 仍拥有格式展示名与虚拟节点，两者复用唯一节点行/父链实现，不能为了只读消费引入插件注册与写运行态。节点行在数据库边界按 schema 接纳，schema 与类型共用定义。

桌面验收入口为 `node scripts/e2e/bundled-plugins/document-projection.acceptance.mjs`。使用真实项目与同一 inode，对照启用时的正文、停用时的持久快照、无快照时的错误及重新启用后的读取。
