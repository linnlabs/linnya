# 来件（Renderer）

本域拥有外部来件的跨进程适配、嵌入总览「等你处理」的分页读取与单件详情编排、项目来件设置弹窗、安全外链校验、通知格式化与对话引用交互。来件拉取、存储、去重、通知派发、送达队列与合并计数均归后端；Renderer 仅消费 `@app/schemas/inbox` 正式合同，不自行推断、补造或手工累加待处理数，也不建立轮询。

## 合同与边界

[来件登记](./features/registration/README.md) 复用样本原件和接收回执。定时任务页提供插槽，页面装配层传项目选项并负责返回原件。登记变动只通知当前打开的相关视图，原件变化由同一份项目变更序号驱动。


- **跨进程适配**（`adapters/inboxClient.ts`）：经 `window.electronAPI.inbox` 调用 `overview`、`list`、`update`、`configure`，并订阅 `onChanged(projectId)` 与 `onNotify(event, open)`。每次返回均以 `InboxOverviewPageSchema`、`InboxPageSchema`、`InboxItemSchema`、`InboxSettingsSchema` 严格解析；通知事件使用 `InboxNoticeSchema.safeParse` 接纳，无效载荷只记诊断日志。不再暴露独立 `pendingTotal` 接口，待处理总数统一读总览汇总的 `attention_count`。
- **状态存储**（`store/`）：
  - `useInboxStore`：按 `projectId` 隔离保存变更序号 `changeSeqByProject`，供已挂载视图感知后台来件变化，不再维护第二套项目待处理数。
  - `useInboxSettingsModalStore`：持有项目来件设置弹窗的开关与初始目标 `projectId`。
- **纯函数**（`functions/`）：
  - `inboxUrl.ts`：严格校验原文外链，仅允许 `http:` / `https:` 协议；打开原文走现有 `@/shared/utils/openExternalUrl` 端口。
  - `inboxPresentation.ts`：通知文案格式化（不包含任何来件正文）、跨项目分页合并去重（按 `(project_id, id)` 键）、方向（发出项标为“已发送”）/处理/送达状态呈现、项目对话选择器选项投影。
- **编排**（`orchestration/`）：
  - `useInboxOverviewFeed`：供总览页面调用 `inboxClient.overview({ project_id?, status?, order?, limit, cursor? })` 分页读取来件，游标视为不透明令牌；收到变更或项目列表变化时按当前代次重读并保留已展开深度。
  - `useInboxItemDetail`：按 `(projectId, itemId)` 直接经 `inboxClient.list({ project_id, item_id })` 读取原件详情，不依赖当前分页或筛选；严格校验当前定位与项目可见性，仅在成功展示后自动上报已读，并托管标为已处理、恢复待处理和送到已有对话动作。
  - `useProjectInboxSettings`：读取并更新单个项目的静音提醒与默认送达对话配置。
  - `startInboxLifecycle`：订阅 `onChanged` 与 `onNotify`，变更时仅递增项目变更序号；汇总刷新由应用层 `startWorkbenchAppLifecycle` 接到共用的 `refreshWorkbench`。
- **界面与样式**（`ui/`、`styles/`）：
  - `InboxItemDetail` 嵌入总览分栏右面板，复用 `ProjectInboxDetailPane` 与 `ProjectInboxDeliverDialog`。
  - `ProjectInboxSettingsModal` 复用 `ProjectInboxSettingsBar` 与 `@linnya/renderer-ui` 的 `Modal`、`CustomSelect`、`Switch`、`BaseButton`、`LinkButton`、`SkeletonRows`。
  - 本域不直接依赖 `workbench`、`workspace`、`conversation` 或 `app/layout`；项目列表、当前项目已有对话列表、通知导航与全局提示均由 `app/pages/WorkbenchPage` 与 `app/workflows/inbox` 在应用层装配。

## 交互约定

- 不再保留独立的“收件箱”页签、独立项目收件中心弹层或重复项目计数角标。跨项目和单项目来件统一在总览「等你处理」中浏览与处理；项目侧栏改为进入同一页并带项目筛选的「等你处理」快捷方式。
- 详情成功加载并展示后自动上报已读；加载失败、列表浏览或收到通知均不触发已读。
- 发出项明确显示“已发送”，沿用独立处理状态。标为已处理时若仍有送达排队，明确提示“已排入对话，标为已处理不会撤回”。
- 默认仅收件。单条「送到已有对话」或新来件默认目标只接受本项目已有的 Linnya 对话，不会新建对话或启动运行。同一原件已入队或已送达后显示目标对话链接（不可用时显示“原对话不可用”），不再展示第二个送达按钮。
- 项目来件设置可从总览「等你处理」页尾、来件详情以及项目更多菜单打开。
- 收到 `onNotify(event, false)` 时在前台通过原全局通知区提示不含正文的摘要并提供「查看」入口（若前台已停留在对应来件或该项目来件视图则不重复弹出）；收到 `onNotify(event, true)` 或点击「查看」时走正式导航屏障进入总览直达原件或对应项目来件筛选。
