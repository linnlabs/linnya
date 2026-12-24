# 自定义 Agent（Renderer）

`domains/custom-agents` 拥有 Agent 管理整页（列表、新建与编辑、同页只读历史版本、最近删除与改名恢复、复制一份、版本冲突处理、删除与撤销）。它消费 `@app/schemas/custom-agents` 与 `@app/schemas/custom-agent-requests` 合同，整页 UI 按需随异步页面加载，不进入应用首屏 bundle；列表快照由 App 启动时的 `startCustomAgentsLifecycle` 常驻加载，供管理页和对话里的用户 Agent 名录共用。

## 结构与职责

- `adapters/customAgentsClient.ts`：经 `window.electronAPI.customAgents` 调用 preload，并在边界使用 Zod schema 解析结果。
- `store/customAgentsStore.ts`：只保存最近一次读取的列表快照、加载状态与变化序号，全部为同步读写。
- `functions/`：纯业务规则——草稿与合同互转、草稿与基准比对、字段校验与错误显示条件、模型/项目选项组装、技能勾选（`customAgentSkillSelection`）、项目筛选与摘要、修改人文案、业务失败码映射、历史版本只读设置行、软删除剩余天数、副本名称与改名恢复建议。
- `orchestration/`：合并刷新（`refreshCustomAgents`）、应用期间常驻的 `onChanged` 推送订阅（`startCustomAgentsLifecycle`）、保存与冲突协议编排（`customAgentEditorFlow`）、编辑会话（`useCustomAgentEditorSession`）、历史版本会话（`useCustomAgentVersionHistory`）、删除与撤销（`useCustomAgentDeleteFlow`）、最近删除与改名恢复（`useRecentlyDeletedCustomAgents`）。
- `ui/`：`CustomAgentsView`、`CustomAgentList`、`CustomAgentListRow`、`RecentlyDeletedAgentsSection`、`RenameRestoreAgentModal`、`CustomAgentEditor`、`CustomAgentEditorSidebar`、`CustomAgentSkillsSelect`（内容在 `CustomAgentSkillsPanel`）、`CustomAgentHistoryView`、`CustomAgentMoreMenu`、`DeleteCustomAgentDialog`。

## 交互约定

- 列表页分“我的 Agent”（末尾有已删除项时展示可展开的“最近删除”，默认收起）与“内置”两组；内置组取自与对话输入框“+”菜单一致的 `useConversationAgentChoices()`，只读不可点。
- 新建与编辑共用 `CustomAgentEditor`：点击头像打开懒加载的 `EntityIconPicker`，在“简约”图标、“手绘”人物或“文字”里选择；图标（文字）颜色和背景颜色（浅色、深色两档）分开选，手绘人物只选背景；新建时选过图标即保持所选，没选过才按名称首字实时生成；从项目侧栏进入时默认带上该项目。
- 技能只有一个勾选列表：“全选”存成 `all`，以后安装的技能也自动可用；逐项勾满等同全选，一项不勾就是不用技能。
- 已保存但当前不可用的模型或未安装的技能照样展示并标注，不自动移除，保存其他项时原样保留。
- 编辑已有 Agent 时页头“保存”前是“试聊”：没有未保存改动直接进入新对话并由该 Agent 接手；有改动时先走同一套校验与保存，保存成功才进入，失败或遇到版本冲突留在编辑页；保存中禁用，新建未保存时不显示。
- 离开编辑页（返回、点侧栏、切场景、打开历史版本或从编辑页复制）经 `navigationLeaveGuardPort` / 放弃确认框询问“放弃修改？”；无未保存改动时不问。
- 历史版本在同一页切换为只读查看，最新在上，一键恢复不弹确认；遇 `version_conflict` 重读版本列表并提示查看最新版。
- 复制一份将完整定义带入新建页并自动生成不重名的副本名称；未保存不产生新 Agent，离开照旧询问。
- 删除确认后提示“已删除“名称””并带“撤销”；若有未结束的定时任务正在使用该 Agent，由 app 层注入计数函数并在删除确认框补充停用与恢复说明。最近删除区恢复遇重名时弹出“换个名称恢复”弹窗，已过期项不列出。
