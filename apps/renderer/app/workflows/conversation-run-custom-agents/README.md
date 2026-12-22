# Conversation Run Custom Agents

回答末尾“这一轮改了哪些 Agent”卡片的 port 实现。

- `orchestration/createRunCustomAgentsPort.ts`：读 `conversation-run-custom-agents:list`，按新建/修改/已删除生成卡片；新建卡片经 `customAgentsClient.get` 读定义，再取项目名、模型目录与权限/技能规则；查看打开 Agent 管理页并定位，撤销调用 `conversation-run-custom-agents:undo`，按成功、`changed_later` 与其他失败给提示。
- `functions/formatRunCustomAgentDetailLine.ts`：新建卡片第三行规则（项目 · 模型和权限 · 技能）。
- `functions/formatRunCustomAgentChangedFields.ts`：修改卡片第二行字段列表。
- `functions/resolveRunCustomAgentUndoNotice.ts`：撤销三种结果的文案。
