# User Agents

对话展示用户自定义 Agent 的只读名录。

- `definitions/userAgentDirectory.ts`：`UserAgentEntry`（运行时身份 `custom:<编号>`，含固定/跟随模型与权限上限 `permissionCap`）与只读端口 `UserAgentDirectoryPort`；`ready` 只在列表读取成功后为 true。
- `registry/userAgentDirectoryPort.ts`：登记与查找；未登记（夹具、单测）时当作空名录。
- `functions/findUserAgent.ts`：按编号优先、只有名字时按名字查；已删除时统一返回名字、默认文字头像与灰色浅底、图标跟随背景的颜色。
- `functions/groupUserAgentsByProject.ts`：按当前项目把带项目归属的条目分成本项目、所有项目和按项目分组的其他；没有当前项目时带项目的都算其他，多项目条目在每个所属项目下都出现。
- `ui/UserAgentIdentity.vue`：20px `EntityAvatar`、名字与说明同一行，放不下只省略说明。

端口实现位于 `apps/renderer/app/workflows/user-agent-directory/`，读取 custom-agents store；App 启动时由 `startCustomAgentsLifecycle` 常驻加载列表。
