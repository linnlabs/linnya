# User Agents

对话展示用户自定义 Agent 的只读名录。

- `definitions/userAgentDirectory.ts`：`UserAgentEntry`（运行时身份 `custom:<编号>`）与只读端口 `UserAgentDirectoryPort`。
- `registry/userAgentDirectoryPort.ts`：登记与查找；未登记（夹具、单测）时当作空名录。
- `functions/findUserAgent.ts`：按编号优先、只有名字时按名字查；已删除时统一返回名字、默认文字头像与 `gray` 颜色。
- `ui/UserAgentIdentity.vue`：20px `EntityAvatar`、名字与说明同一行，放不下只省略说明。

端口实现位于 `apps/renderer/app/workflows/user-agent-directory/`，读取 custom-agents store；App 启动时由 `startCustomAgentsAppLifecycle` 常驻加载列表。
