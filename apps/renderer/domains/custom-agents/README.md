# 自定义 Agent（Renderer）

`domains/custom-agents` 拥有 Agent 管理整页（列表、新建与编辑、版本冲突处理、删除与撤销）。它消费 `@app/schemas/custom-agents` 与 `@app/schemas/custom-agent-requests` 合同，按需随异步页面加载，不进入应用首屏 bundle。

## 结构与职责

- `adapters/customAgentsClient.ts`：经 `window.electronAPI.customAgents` 调用 preload，并在边界使用 Zod schema 解析结果。
- `store/customAgentsStore.ts`：只保存最近一次读取的列表快照、加载状态与变化序号，全部为同步读写。
- `functions/`：纯业务规则——草稿与合同互转、草稿与基准比对、字段校验与错误显示条件、模型/技能/项目选项组装、项目筛选与摘要、修改人文案、业务失败码映射。
- `orchestration/`：合并刷新（`refreshCustomAgents`）、页面生命周期的 `onChanged` 推送订阅（`startCustomAgentsLifecycle`）、保存与冲突协议编排（`customAgentEditorFlow`）、编辑会话状态与流程（`useCustomAgentEditorSession`）及删除与撤销流程（`useCustomAgentDeleteFlow`）。
- `ui/`：`CustomAgentsView`、`CustomAgentList`、`CustomAgentListRow`、`CustomAgentEditor`、`CustomAgentEditorSidebar`、`CustomAgentMoreMenu`、`DeleteCustomAgentDialog`。

## 交互约定

- 列表页分“我的 Agent”与“内置”两组；内置组取自与对话输入框“+”菜单一致的 `useConversationAgentChoices()`，只读不可点。
- 新建与编辑共用 `CustomAgentEditor`：新建时头像随名称首字实时生成，颜色经 `defaultCustomAgentColor` 自动挑选；从项目侧栏进入时默认带上该项目。
- 已保存但当前不可用的模型或未安装的技能照样展示并标注，不自动移除，保存其他项时原样保留。
- 离开编辑页（返回、点侧栏、切场景）经 `navigationLeaveGuardPort` 统一询问“放弃修改？”；无未保存改动时不问。
- 收到推送更新时，无未保存改动直接载入最新版，有未保存改动则留待保存触发 `version_conflict`（“用我的覆盖” / “查看新的”）；在别处被删时提示并返回列表。
- 删除确认后提示“已删除“名称””并带“撤销”；撤销遇重名提示名称已被占用。
