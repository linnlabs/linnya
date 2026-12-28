# 块引用内存快照

编码规则由 `@app/schemas` 定义；`functions/createBlockRefSnapshot.ts`
适配现有 Web
Crypto，计算整篇文档的 ref 映射并检查碰撞。`orchestration/registerBlockRefSnapshot.ts`
在全部计算成功后一次提交给
`shared/stores/blockIndexSnapshotStore.ts`，失败不会覆盖旧快照。

Store 只保存内存快照和同步查询/清理 action；Editor 在加载或去抖编辑后注册，Conversation 只查询。同一文档在有效期内再次注册完全相同的有序块 ID 时，复用已经过碰撞检查的映射，按本次成功交付的时间重新计时。异步计算前即固定本次块列表。增删、重排和过期后重新计算。并发注册按发起顺序以最新一次为准，防止较早的长列表在撤销后覆盖新快照。快照仍只保留在本页内存。
