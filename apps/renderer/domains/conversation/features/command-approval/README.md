# Command Approval Renderer

## 1. 功能

这个 feature 是对话中的审批显示层。它展示 App Server approval owner 推送的 pending command approval，并把用户选择提交回同一 owner。全局权限档位不在这里设置，统一在 Settings 页面管理；这样用户不会在两个位置看到互相冲突的权限状态。

## 2. 文件和数据流

```text
command-approval/
├── definitions/commandApprovalView.ts  # Renderer 安全投影
├── functions/resolveCommandApprovalReasonMessage.ts
├── orchestration/useCommandApproval.ts # 注册页面、拉取 snapshot、reply
├── store/commandApprovalProjectionStore.ts
└── ui/{CommandApprovalPanel,CommandApprovalPageOwner}.vue
```

数据方向固定为：App Server host → gateway → projection store → panel；用户点击 → orchestration → IPC → App Server host。store 只保存投影和 loading/error，不持有 resolver、不写权限文件、不调用业务规则。

App 和独立审批验收页各自挂载一个无界面的 `CommandApprovalPageOwner`。它在挂载时订阅并打开审批页，卸载时中止当前页。切换对话只改变 `CommandApprovalPanel` 的筛选范围，不重建审批订阅。
总览传 `frameless` 省去外框、终端标记与可见审批标题，审批区仍用本地化的审批标题作为读屏名称。宿主通过 `panelTitle` 传入已经展示的标题，只有无外框且模型说明与标题完全相同时才省去重复的说明。完整命令与审批原因始终保留。

## 3. 展示字段

投影允许展示：命令摘要、可选的模型说明、工作目录的用户可读摘要、审批原因、可用选择、请求状态和错误提示。模型说明来自冻结 proposal，只作为单行展示并必须与完整原始命令同时出现；它不能替换命令，也不能作为可信警告或风险原因。完整环境、PID、内部 appData 路径、保护输入和原始 artifact 不进入 Vue。

pending 同时携带 `agent_run_id / origin_tool_call_id / command_execution_id`。
命令卡通过本 feature 的公开投影 store 按 conversation + run + tool 精确显示审批等待；
这些身份用于关联，不能根据 command 文本猜测归属。审批回复成功不表示命令已执行或已结束，
真实执行终态仍由 command-execution-presentation 消费 Commands owner 的 settlement。

可用选择来自请求的 `available_choices`：

- `allow_once`：只执行这次。
- `allow_for_conversation`：本对话记住同一简单命令前缀和匹配上下文。
- `deny`：拒绝启动。

read-only 的升级请求必须显示“从只读提升到标准”的原因；固定风险请求显示 rule category 的稳定中文说明，不直接把模型提供的任意描述渲染为可信警告。

## 4. 页面失效和重复点击

页面挂载时注册 page ticket 并读取当前 snapshot；reload 后旧 ticket 失效。按钮提交期间锁定当前请求，重复点击由 owner 再次拒绝。请求已被另一个页面处理、owner 已结束或 conversation 正在清理时，页面显示不可用并重新读取 snapshot，而不是假装成功。

openPage 响应与 changed 推送存在交错：当前 open 代次暂存完整推送，取得正式 page ticket 后只接纳
同 ticket 最新快照，避免旧 open 快照把已审批请求恢复成 pending。新页面取代旧页面、组件卸载或
open 失败都会丢弃该代；组件通过 AbortSignal 在 open 未返回时结束本页。旧回复不能重新打开或清空新页。

## 5. 组件规范

复用共享 Button、Dialog、ScrollArea 和 typography 组件。文案只表达用户需要做的决定，不在页面重复解释完整沙箱架构。不要为颜色、padding、弹窗宽度写测试；这些属于共享组件和人工验收。

## 6. 测试门禁

`commandApprovalRenderer.integration.test.ts` 覆盖无警告挂载、待审批命令与按钮展示、卸载清理、当前 conversation 过滤、三种选择、重复 reply、页面 ticket 失效、reload 恢复和 owner 错误投影。测试 IPC 行为和业务状态，不做大面积 snapshot。
