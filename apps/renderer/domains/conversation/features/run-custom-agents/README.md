# Run Custom Agents

一轮回复里用户 Agent 被创建、修改或删除时，回答末尾每个 Agent 一张卡片：

- 新建：头像、名称、什么时候用它（一行省略）、第三行“项目 · 模型与权限 · Skill”（查不到的项目不写，全部查不到时整段省略；模型查不到时写“已不可用”），右侧“查看”“撤销”（`can_undo` 才显示）。
- 修改：第二行“已修改：…”按 `changed_fields` 列字段，撤销后改为“已撤销修改”，无第三行；不显示说明行。
- 已删除：只有名称和“已删除”，没有按钮。
- 运行中不显示，本轮结束后才读；Agent 有变化时重读，卡片显示当前事实。
- Conversation 只负责摆放：卡片文字、图标和按钮都由 port 给出，这里不解释自定义 Agent 的规则。
- port 实现位于 `apps/renderer/app/workflows/conversation-run-custom-agents/`，读
  `conversation-run-custom-agents:list`，按需经 `customAgentsClient.get` 读新建时的说明、项目、模型、权限与 Skill；
  “查看”打开设置窗里该 Agent 的编辑页，列表按当前所在范围的项目筛选，“撤销”按卡片所在那一轮的运行编号调用 `conversation-run-custom-agents:undo`。
- 读取时机与缓存和定时任务卡片共用 `shared/run-cards/`；操作转发时带上卡片所在的请求范围，未注册 port（夹具、单测）时不显示。
