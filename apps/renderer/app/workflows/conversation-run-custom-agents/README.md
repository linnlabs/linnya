# Conversation Run Custom Agents

回答末尾“这一轮改了哪些 Agent”卡片的 port 实现。

- `orchestration/createRunCustomAgentsPort.ts`：读 `conversation-run-custom-agents:list`，按新建/修改/已删除生成卡片；新建卡片经 `customAgentsClient.get` 读定义，再取项目名、模型目录与权限/Skill 规则；查看调用 `openCustomAgentsSettings`，带当前导航范围的项目和该 Agent，撤销按 `act` 传入的卡片所在请求里的运行编号调用 `conversation-run-custom-agents:undo`，按成功、`changed_later` 与其他失败给提示。
- `functions/formatRunCustomAgentDetailLine.ts`：新建卡片第三行规则（项目 · 模型和权限 · Skill）；查不到的项目不写、整段都查不到时省略，查不到的模型写“已不可用”。
- `functions/formatRunCustomAgentChangedFields.ts`：修改卡片第二行字段列表。
- `functions/resolveRunCustomAgentUndoNotice.ts`：撤销三种结果的文案。
