# Document asset ownership

该 app-level shared use case 只拥有文档与 asset 的 durable 归属关系：
`document_asset_links`。它不知道 asset 是 raster image、SVG 还是未来其他明确媒体，也不负责
ingress、内容验证或 materialization。

`document-image-assets` 与 `document-svg-assets` 作为 sibling use cases 各自完成媒体接管，随后
调用这里的窄 `DocumentAssetOwnershipPort`。共享 ownership 避免两种媒体重复读写关系表，同时
不会演变成包含 admission、存储和渲染的全局 media manager。

`releaseDocumentAssetOwnership` 只解除指定 document ID 与 asset IDs 的关系，可以重复执行。
调用方必须先提交自己的可达性变更并保留待释放记录，以支持中断后的重试。
该操作不直接删除资产或文件；其他文档、项目、对话的引用及现有物理 GC 规则保持不变。

`reconcileDocumentAssetOwnership` 接收调用方已经计算好的完整可达集合，在当前同步事务内登记并释放其余文档归属。版本裁剪与归属可以在同一SQLite事务时使用它，失败整体回滚；若跨事务异步释放，仍须按上面的持久重试规则。它不负责推测current/history/undo的业务可达性，也不删除物理字节。

独立 CLI 的图片与 SVG 接管从 `index.ts` 引入文档归属。传入上传原名时，归属写入经资产域的 `registerUploadName` 入口在同一事务内登记名称。项目原名查询、图片目录与缩略图从 `projectReads.ts` 引入；这些读取需要项目或会话数据，放在单独的入口可以避免独立 CLI 加载项目生命周期和应用 schemas。
