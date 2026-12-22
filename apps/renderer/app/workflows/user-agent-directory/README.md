# User Agent Directory

把 custom-agents store 的自定义 Agent 列表投影为 Conversation 使用的只读名录端口。

- `orchestration/createUserAgentDirectoryPort.ts`：在 App 层读取 `useCustomAgentsStore()`，给编号补 `custom:` 运行时前缀；列表由 App 启动的 custom-agents 生命周期常驻更新。
- 登记位置在 `apps/renderer/app/App.vue`，启动位置在 `apps/renderer/app/main.js`。
