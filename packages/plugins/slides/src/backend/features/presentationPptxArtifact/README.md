# Presentation PPTX Artifact

该 feature 拥有 generated Slides 当前 revision 的 PPTX 派生 artifact。

- 语义 revision 的事实是 `deckSource + DeckSpec`。
- `pptx_revision_id` 只有与 `current_revision_id` 相等时，BLOB 才可读取。
- 该相等关系由 repository 的匹配读取和 current-revision CAS 写入维护；SQLite 外键无法表达相等关系，也无法通过 `ADD COLUMN` 为升级库补成与新库一致的约束。
- 缺失 artifact 由导出或依赖 package 的查询按需物化，并通过 revision CAS 附着。
- 同一进程内相同 revision 的并发请求共享一次物化；交互提交不启动后台 PPTX 作业。
- v9 迁移同时为尚无 history context 的旧 current revision 回填主题和现有 asset binding，保证升级后的首次人工编辑可以严格继承资产可达性。
- v13 迁移按当前 DeckSpec 的结构化元素定位原生图表和表格。旧工作簿的表范围、零值和类目点图的系列可能与源码不符，表格的单元格下划线也可能丢失。升级时仅清空匹配当前修订的 `pptx_revision_id`，保留原有字节、修订、草稿和编译结果。不含这两类元素的文稿不受影响。首次需要成品时用当前写入器生成，失败仍为待生成，成功后按原 CAS 规则复用。迁移不声明与旧写入器兼容，重启后生效。

这条边界让画布更新不再等待 ZIP/XML/PPTX 写出，也避免后台物化与交互编译争用单 worker。
