import type { MessageCatalogContribution } from '@app/localization';

/**
 * 定时任务常驻首屏的文案子集（通知、状态、运行失败原因与回答末尾卡片）。
 * 整页列表/详情/编辑表单的文案留在 `scheduledTaskMessageCatalog.ts`，随异步整页按需加载，不进首屏入口。
 */
export const SCHEDULED_TASK_RUNTIME_MESSAGE_FALLBACKS = {
  'scheduledTasks.detail.enabled': '已启用',
  'scheduledTasks.state.scheduled': '下次 {time}',
  'scheduledTasks.state.running': '运行中',
  'scheduledTasks.state.queued': '排队中',
  'scheduledTasks.state.awaitingApproval': '待批准',
  'scheduledTasks.state.paused': '已暂停',
  'scheduledTasks.state.pausedAfterFailures': '连续失败，已暂停',
  'scheduledTasks.state.pausedUnviewed': '未查看结果，已暂停',
  'scheduledTasks.state.pausedAgentDeleted': 'Agent 已删除，已停用',
  'scheduledTasks.state.finished': '已结束',

  'scheduledTasks.runReason.appNotRunning': '应用未运行',
  'scheduledTasks.runReason.previousStillRunning': '上一次运行尚未结束',
  'scheduledTasks.runReason.previousAwaitingApproval': '上一次运行等待你批准',
  'scheduledTasks.runReason.missedPolicySkip': '策略设为跳过错过的运行',
  'scheduledTasks.runReason.outsideCatchUpWindow': '超出补执行范围（仅补执行 7 天内最近一次）',
  'scheduledTasks.runReason.modelUnavailable': '模型不可用',
  'scheduledTasks.runReason.agentUnavailable': 'Agent 已删除',
  'scheduledTasks.runReason.runFailed': '运行失败',
  'scheduledTasks.runReason.appQuit': '应用退出时仍在运行',
  'scheduledTasks.runReason.stoppedByUser': '你已停止此次运行',
  'scheduledTasks.runReason.taskDeleted': '任务已删除',
  'scheduledTasks.runReason.projectDeleted': '项目已删除',

  'scheduledTasks.runNow.queued': '运行名额已满，已加入队列首位。',
  'scheduledTasks.actionFailed': '操作未完成：{reason}',
  'scheduledTasks.actionError.agentUnavailable': '所用的 Agent 已删除',
  'scheduledTasks.state.awaitingEnable': '待启用',
  'scheduledTasks.notify.awaitingEnable': '外部 Agent 新建或修改了定时任务“{name}”，启用后才会按计划运行。',
  'scheduledTasks.notify.commandApprovalInterrupted': '定时任务“{name}”的待审批请求因应用重启已失效，请在定时任务中查看。',
  'scheduledTasks.notify.completed': '定时任务“{name}”已完成。',
  'scheduledTasks.notify.awaitingApproval': '定时任务“{name}”正在等待你批准命令。',
  'scheduledTasks.notify.approvalInterrupted': '定时任务“{name}”的待审批请求因应用重启已失效，请打开对话查看。',
  'scheduledTasks.notify.failed': '定时任务“{name}”未完成：{reason}。',
  'scheduledTasks.notify.autoPausedFailures': '定时任务“{name}”连续失败，已自动暂停。',
  'scheduledTasks.notify.autoPausedUnviewed': '定时任务“{name}”连续 14 天未查看结果，已自动暂停。',
  'scheduledTasks.notify.catchUp': '已补执行 {count} 个错过的定时任务。',
  'scheduledTasks.card.view': '查看',
  'scheduledTasks.card.lowerToStandard': '改为标准',
  'scheduledTasks.card.fullAccessWarning': '无人在场时自动允许所有命令，包括删除和上传文件。',
  'scheduledTasks.card.aboveConversation': '此任务的命令权限高于当前对话。',
  'scheduledTasks.card.deleted': '已删除',
  'scheduledTasks.card.updated': '已修改',
  'scheduledTasks.card.lowered': '“{name}”的命令权限已改为“标准”。',
} as const;

export type ScheduledTaskRuntimeMessageKey = keyof typeof SCHEDULED_TASK_RUNTIME_MESSAGE_FALLBACKS;

export const SCHEDULED_TASK_RUNTIME_MESSAGE_EN: Readonly<Record<ScheduledTaskRuntimeMessageKey, string>> = {
  'scheduledTasks.detail.enabled': 'On',
  'scheduledTasks.state.scheduled': 'Next: {time}',
  'scheduledTasks.state.running': 'Running',
  'scheduledTasks.state.queued': 'Queued',
  'scheduledTasks.state.awaitingApproval': 'Awaiting your approval',
  'scheduledTasks.state.paused': 'Paused',
  'scheduledTasks.state.pausedAfterFailures': 'Paused after failures',
  'scheduledTasks.state.pausedUnviewed': 'Paused, results unread',
  'scheduledTasks.state.pausedAgentDeleted': 'Agent deleted, off',
  'scheduledTasks.state.finished': 'Finished',

  'scheduledTasks.runReason.appNotRunning': 'The app was not running',
  'scheduledTasks.runReason.previousStillRunning': 'The previous run was still in progress',
  'scheduledTasks.runReason.previousAwaitingApproval': 'The previous run was awaiting your approval',
  'scheduledTasks.runReason.missedPolicySkip': 'Set to skip missed runs',
  'scheduledTasks.runReason.outsideCatchUpWindow': 'Outside catch-up window (only the latest missed run within 7 days runs)',
  'scheduledTasks.runReason.modelUnavailable': 'Model unavailable',
  'scheduledTasks.runReason.agentUnavailable': 'Agent deleted',
  'scheduledTasks.runReason.runFailed': 'The run encountered an error',
  'scheduledTasks.runReason.appQuit': 'Still running when the app quit',
  'scheduledTasks.runReason.stoppedByUser': 'You stopped this run',
  'scheduledTasks.runReason.taskDeleted': 'Task deleted',
  'scheduledTasks.runReason.projectDeleted': 'Project deleted',

  'scheduledTasks.runNow.queued': 'All run slots are busy; queued first.',
  'scheduledTasks.actionFailed': 'Operation did not complete: {reason}',
  'scheduledTasks.actionError.agentUnavailable': 'the selected agent was deleted',
  'scheduledTasks.state.awaitingEnable': 'Waiting for you to turn on',
  'scheduledTasks.notify.awaitingEnable': 'An external agent created or changed scheduled task “{name}”. Turn it on to let it run on schedule.',
  'scheduledTasks.notify.commandApprovalInterrupted': 'The approval scheduled task “{name}” was waiting for expired when the app restarted. Open the task to review.',
  'scheduledTasks.notify.completed': 'Scheduled task “{name}” finished.',
  'scheduledTasks.notify.awaitingApproval': 'Scheduled task “{name}” is awaiting your approval.',
  'scheduledTasks.notify.approvalInterrupted': 'The approval scheduled task “{name}” was waiting for expired when the app restarted. Open the conversation to review.',
  'scheduledTasks.notify.failed': 'Scheduled task “{name}” did not complete: {reason}.',
  'scheduledTasks.notify.autoPausedFailures': 'Scheduled task “{name}” failed several times in a row and was paused.',
  'scheduledTasks.notify.autoPausedUnviewed': 'Scheduled task “{name}” was paused because its results went unread for 14 days.',
  'scheduledTasks.notify.catchUp': 'Caught up on {count} missed scheduled tasks.',
  'scheduledTasks.card.view': 'View',
  'scheduledTasks.card.lowerToStandard': 'Change to Standard',
  'scheduledTasks.card.fullAccessWarning': 'Runs with no one present and allows every command, including deleting and uploading files.',
  'scheduledTasks.card.aboveConversation': 'This task has a higher command permission than this conversation.',
  'scheduledTasks.card.deleted': 'Deleted',
  'scheduledTasks.card.updated': 'Updated',
  'scheduledTasks.card.lowered': 'Command permission for “{name}” is now Standard.',
};

export const SCHEDULED_TASK_RUNTIME_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'domain-scheduled-tasks-runtime',
  catalogs: {
    'zh-CN': SCHEDULED_TASK_RUNTIME_MESSAGE_FALLBACKS,
    'en-US': SCHEDULED_TASK_RUNTIME_MESSAGE_EN,
  },
};
