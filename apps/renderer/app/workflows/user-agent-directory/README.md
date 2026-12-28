# User Agent Directory

把 custom-agents store 的自定义 Agent 列表投影为 Conversation 使用的只读名录端口。

- `orchestration/createUserAgentDirectoryPort.ts`：在 App 层读取 `useCustomAgentsStore()` 与项目顺序，给编号补 `custom:` 运行时前缀，并支持按编号查询已删除 Agent 的名字；列表读取成功后才标记为就绪，读取失败时不把会话里的 Agent 判为已删除。列表由 App 启动的 custom-agents 生命周期常驻更新。
- `functions/countAgentsOnlyInProject.ts`：统计只属于指定项目、不同时属于其他项目的用户 Agent 数量，供项目删除确认提示使用。
- `functions/countScheduledTasksUsingAgent.ts`：统计正在使用指定用户 Agent 的未结束定时任务数，由 `workflows/custom-agents-settings` 提供给“我的 Agent”页的删除确认框。
- 登记位置在 `apps/renderer/app/App.vue`，启动位置在 `apps/renderer/app/main.js`。
