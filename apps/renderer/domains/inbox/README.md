# 项目收件箱（Renderer）

本域拥有项目范围收件箱的跨进程适配、计数与弹层状态、纯展示规则、交互编排与界面组件。来件拉取、存储、去重、通知派发与送达队列均归后端；Renderer 仅消费 `@app/schemas/inbox` 正式合同，不自行推断或补造数据，也不建立轮询。

## 合同与边界

- **跨进程适配**（`adapters/inboxClient.ts`）：经 `window.electronAPI.inbox` 调用 `list`、`update`、`configure`，并订阅 `onChanged(projectId)` 与 `onNotify(event, open)`。每次返回均以 `InboxPageSchema`、`InboxItemSchema`、`InboxSettingsSchema` 严格解析；通知事件使用 `InboxNoticeSchema.safeParse` 接纳，无效载荷只记诊断日志。
- **状态存储**（`store/`）：
  - `useInboxStore`：按 `projectId` 隔离保存各项目的 `pendingCount`、`unreadCount` 与变更序号 `changeSeq`，只暴露同步读取与写入动作。
  - `useInboxModalStore`：持有收件箱弹层的打开态、目标 `projectId`、目标 `itemId` 与打开序号，不新增全局顶层场景。
- **纯函数**（`functions/`）：
  - `inboxUrl.ts`：严格校验原文外链，仅允许 `http:` / `https:` 协议；打开原文走现有 `@/shared/utils/openExternalUrl` 端口。
  - `inboxPresentation.ts`：通知文案格式化（不包含任何来件正文）、分页合并去重、单条更新与计数推导、交接/方向/处理状态呈现、项目对话选择器选项投影。
- **编排**（`orchestration/`）：
  - `refreshProjectInboxCount`：按项目合并并发请求，后台静默更新未处理数与未读数，不触发提示。
  - `startInboxLifecycle`：订阅 `onChanged` 与 `onNotify`，在收到变更事件时按项目刷新计数。
  - `useProjectInboxController`：管理弹层内状态筛选（待处理 / 已处理 / 全部）、按 `item_id` 精确查件（默认 `status: 'all'`）、加载更多、已读/已处理/恢复待处理、手工交给 Agent 与项目配置，并以代次和 `projectId` 校验保证切换项目时丢弃过时响应。
- **界面与样式**（`ui/`、`styles/`）：
  - `ProjectInboxModal` 复用 `@linnya/renderer-ui` 的 `Modal`、`SegmentedTabs`、`Switch`、`CustomSelect`、`BaseButton`、`IconButton`、`LinkButton`、`ActionButtons`、`SkeletonRows` 与 `DETAIL_PANE_CLASSES`，按需异步加载。
  - 本域不直接依赖 `workspace`、`conversation` 或 `app/layout`；项目名称、当前项目已有对话列表、通知导航与全局提示均由 `app/workflows/inbox` 在应用层装配。

## 交互约定

- 项目侧栏在「定时任务」下方提供「收件箱」入口并显示当前项目的未处理数角标；切换项目时仅展示目标项目的数量与列表。
- 选中未读来件或点击系统通知定位到具体来件时自动上报已读，详情操作栏也保留显式「标为已读」入口。
- 默认送达目标与单条手工「交给 Agent」均仅从当前项目已有对话中选择（默认送达支持清除），并在交互与确认框中明确说明来件将在该对话下一次运行时读取，而不是立即发起新运行。
- 收到 `onNotify(event, false)` 时在前台通过原全局通知区提示不含正文的摘要，并提供「查看」入口；收到 `onNotify(event, true)` 时导航到目标项目并打开收件箱弹层定位到对应来件或汇总列表。
