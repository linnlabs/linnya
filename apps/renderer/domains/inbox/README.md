# 收件箱（Renderer）

本域拥有跨项目收件列表和项目收件箱的跨进程适配、计数与弹层状态、纯展示规则、交互编排与界面组件。来件拉取、存储、去重、通知派发与送达队列均归后端；Renderer 仅消费 `@app/schemas/inbox` 正式合同，不自行推断或补造数据，也不建立轮询。

## 合同与边界

- **跨进程适配**（`adapters/inboxClient.ts`）：经 `window.electronAPI.inbox` 调用 `pendingTotal`、`overview`、`list`、`update`、`configure`，并订阅 `onChanged(projectId)` 与 `onNotify(event, open)`。每次返回均以 `InboxPageSchema`、`InboxItemSchema`、`InboxSettingsSchema` 严格解析；通知事件使用 `InboxNoticeSchema.safeParse` 接纳，无效载荷只记诊断日志。
- **状态存储**（`store/`）：
  - `useInboxStore`：按 `projectId` 隔离保存各项目的 `pendingCount`、`unreadCount` 与变更序号 `changeSeq`，只暴露同步读取与写入动作。
  - `useInboxModalStore`：持有收件箱弹层的打开态、目标 `projectId`、目标 `itemId` 与打开序号，不新增全局顶层场景。
- **纯函数**（`functions/`）：
  - `inboxUrl.ts`：严格校验原文外链，仅允许 `http:` / `https:` 协议；打开原文走现有 `@/shared/utils/openExternalUrl` 端口。
  - `inboxPresentation.ts`：通知文案格式化（不包含任何来件正文）、分页合并去重、单条更新与计数推导、交接/方向/处理状态呈现、项目对话选择器选项投影。
- **编排**（`orchestration/`）：
  - `useInboxPendingTotal` 与 `useInboxOverview`：由总览页面传入项目编号和名称，复用已有变更序号刷新总数与当前筛选。计数独立于分页。列表随页签卸载，按接收顺序翻页，重新读取保留已展开深度。项目删除后退出汇总。
  - `refreshProjectInboxCount`：按项目合并并发请求，后台静默更新未处理数与未读数，不触发提示。
  - `startInboxLifecycle`：订阅 `onChanged` 与 `onNotify`，在收到变更事件时按项目刷新计数。
  - `useProjectInboxController`：管理弹层内状态筛选（待处理 / 已处理 / 全部）、按 `item_id` 精确查件（默认 `status: 'all'`）、加载更多、已读/已处理/恢复待处理、引用到已有对话与项目配置，并以代次和 `projectId` 校验保证切换项目时丢弃过时响应。
- **界面与样式**（`ui/`、`styles/`）：
  - `ProjectInboxModal` 复用 `@linnya/renderer-ui` 的 `Modal`、`SegmentedTabs`、`Switch`、`CustomSelect`、`BaseButton`、`IconButton`、`LinkButton`、`ActionButtons`、`SkeletonRows` 与 `DETAIL_PANE_CLASSES`，按需异步加载。
  - 本域不直接依赖 `workspace`、`conversation` 或 `app/layout`；项目名称、当前项目已有对话列表、通知导航与全局提示均由 `app/workflows/inbox` 在应用层装配。

## 交互约定

- 总览「收件箱」默认显示所有项目的待处理来件。可以按项目及处理状态筛选，也能直接处理或恢复。只在点开来件时把项目和收件编号一起交给原弹层，关闭后留在原筛选。打开弹层时已有的变更序号属于首次加载，不再另起一次刷新打断定位。原件和列表都加载成功后才清除跳转目标，失败重试仍按原编号定位。刷新时若原件仍在已加载的列表之外，按编号同步读取详情，避免先到的变更通知与写入回执错开。
- 项目侧栏在「定时任务」下方提供「收件箱」入口并显示当前项目的未处理数角标；切换项目时仅展示目标项目的数量与列表。
- 选中未读来件或点击系统通知定位到具体来件时自动上报已读，详情操作栏也保留显式「标为已读」入口。
- 默认仅收件。单条「引用到已有对话」或新来件的默认目标只接受本项目已有的 Linnya 对话。没有目标时不预选首条对话，取消后不保留临时选择。引用随该对话下次运行送达，不会启动外部 Agent 或新建对话。「引用已送达」仅说明编号送达，已读和已处理分别记录。
- 收到 `onNotify(event, false)` 时在前台通过原全局通知区提示不含正文的摘要，并提供「查看」入口；收到 `onNotify(event, true)` 时导航到目标项目并打开收件箱弹层定位到对应来件或汇总列表。
