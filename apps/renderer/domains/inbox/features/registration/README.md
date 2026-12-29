# 来件登记（Renderer Feature）

本特性位于 `apps/renderer/domains/inbox/features/registration/`，对外通过独立入口 `apps/renderer/domains/inbox/registration.ts` 提供整页使用的登记区块，原件详情通过特性入口读取登记证据。页面接入由 `ScheduledTasksPage` 通过 `ScheduledTasksView` 的 `#after-list` 插槽装配，`scheduled-tasks` 与 `inbox` 彼此不直接耦合。

## 合同与边界

- **跨进程适配**（`adapters/inboxRegistrationClient.ts`）：调用 `window.electronAPI.inbox.automation(request)`、`window.electronAPI.inbox.list(request)`（样本选择固定 `status: 'all'`）与 `onRegistrationChanged(projectId)`。返回载荷严格经 `InboxAutomationResponseSchema.parse` 与 `InboxPageSchema.parse` 校验。
- **独立本地化**（`definitions/inboxRegistrationMessageCatalog.ts`、`orchestration/ensureInboxRegistrationLocalizationRegistered.ts`）：以独立 owner `domain-inbox-registration` 注册完整中英文文案，不写入既有 `domain-inbox` 文案表。
- **纯规则与呈现**（`functions/inboxRegistrationRules.ts`、`functions/inboxRegistrationPresentation.ts`）：
  - 新建草稿必须先选本项目收件箱样本原件，自动确定 `source` / `account`，并校验名称、插件 ID、目标 ID、接收规则 ID 与 1–24 条目标列不重复的字段映射；
  - 仅 `draft` 与 `paused` 规则允许预览，仅 `enabled` 规则允许暂停；
  - 仅当预览快照的项目、规则 ID、版本、样本 ID 与当前选择完全一致，且接收方返回可提交预览及非空 `binding` 时才允许启用；
  - `uncertain` 运行记录仅允许 `check`、`verify`、`dismiss`（禁止 `retry`）；仅 `rejected` 允许 `retry`；其余状态不提供变更操作。
- **编排控制**（`orchestration/useInboxRegistrationController.ts`）：
  - 仅在界面打开且活跃（`active === true`）时订阅 `inbox.onRegistrationChanged`，关闭或卸载立即释放监听；
  - 支持项目页锁定当前项目与全局页切换项目，切换项目时作废在途请求与旧预览；
  - 对规则与运行记录的操作按 ID 去重互斥，防止重复提交；遇到 `conflict` 或 `retry_unavailable` 时自动刷新当前项目列表并清理过期预览。
- **界面与样式**（`ui/`、`styles/inboxRegistration.css`）：
  - 复用 `@linnya/renderer-ui` 的 `Modal`、`AlertDialog`、`CustomSelect`、`CustomTextInput`、`CustomCheckbox`、`BaseButton`、`IconButton`、`LinkButton`、`ActionButtons`、`SkeletonRows`；
  - 仅消费设计系统语义色、字阶与 4px 间距 token，不引入任何外部 Agent 调用入口。

## 交互安全约定

- 创建草稿后保持 `draft` 状态，绝不自动预览或自动启用。
- 预览弹窗明确展示目标、预计增改结果、`also_delivers` 同时投递提醒与“仅处理未来新来件”说明；须用户显式勾选确认后，才以本次预览的 `binding` + 样本 + 版本提交 `enable`。切换样本、规则、版本或项目后旧预览立即失效。
- 删除规则前弹窗确认并说明会取消尚未执行的排队任务。
- `uncertain` 记录的“人工确认”与“不再处理”均须经 `AlertDialog` 二次确认（默认回车操作设为取消）。

来件详情按原件编号读取同一份登记列表。它只显示已记录的规则、批次、接收结果与人工结论，不调用插件查询或重发。定时任务列表中的原件链接交给页面导航。只有登记状态变化才刷新登记列表，登记通知不会触发待处理角标重新汇总。
