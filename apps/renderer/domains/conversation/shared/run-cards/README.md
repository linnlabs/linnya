# Run Cards

`run-scheduled-tasks` 与 `run-custom-agents` 共用的回答末尾卡片调度。

- `runCardsCache.ts`：按“会话 + 运行”缓存结果（上限 300），由各卡片 feature 各自创建，虚拟列表重新挂载时直接复用。
- `useRunCards.ts`：本轮结束且启用时读取、变化时重读、返回卡片列表和操作转发；转发操作时把卡片所在的请求（会话与运行编号）一起交给 port，feature 只提供类型、port、缓存与提示前缀。
