import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from './gridMessages';

/**
 * 任务表协作界面文案键与中英文默认值（人工放回待办、取消任务、通过、退回与交接说明记录）。
 */
export const TASK_MESSAGES_ZH = {
  'base.grid.task.claimEnd.reclaim': '你把任务「{title}」放回了待办，Agent 的领取已结束',
  'base.grid.task.claimEnd.cancel': '你取消了任务「{title}」，Agent 的领取已结束',
  'base.grid.task.claimEnd.status': '你把任务「{title}」的状态改为「{status}」，Agent 的领取已结束',
  'base.grid.task.claimEnd.cleared': '你清空了任务「{title}」的状态，Agent 的领取已结束',
  'base.grid.task.headerLabel': '协作与审核',
  'base.grid.task.sectionTitle': '任务协作',
  'base.grid.task.claimantLabel': '领取者',
  'base.grid.task.unclaimed': '未领取',
  'base.grid.task.claimedBy': '{claimant}',
  'base.grid.task.claimedByOther': '已由 {claimant} 领取',
  'base.grid.task.lastActivityLabel': '最近活动',
  'base.grid.task.noActivity': '暂无活动',
  'base.grid.task.deliveredByLabel': '交付者',
  'base.grid.task.claimedAtLabel': '领取于',
  'base.grid.task.deliveredAtLabel': '交付于',
  'base.grid.task.openConversation': '打开对话',
  'base.grid.task.untitledConversation': '对话',
  'base.grid.task.handlerInConversation': '{agent} · {conversation}',
  'base.grid.task.handlerDelivered': '{agent} 已交付',
  'base.grid.task.actionReclaim': '放回待办',
  'base.grid.task.actionCancelTask': '取消任务',
  'base.grid.task.actionApprove': '通过',
  'base.grid.task.actionReturn': '退回',
  'base.grid.task.reclaimTitle': '放回待办',
  'base.grid.task.reclaimTitleClaimed': '放回待办 · {claimant} 正在做',
  'base.grid.task.reclaimMessage': '任务回到待办，任何对话都可以重新领取。原领取的对话会收到通知，之后的提交会被拒绝。',
  'base.grid.task.reclaimConfirm': '放回待办',
  'base.grid.task.cancelTaskTitle': '取消任务',
  'base.grid.task.cancelTaskTitleClaimed': '取消任务 · {claimant} 正在做',
  'base.grid.task.cancelTaskMessage': '任务改为取消，不会再被领取。原领取的对话会收到通知，之后的提交会被拒绝。',
  'base.grid.task.cancelTaskConfirm': '取消任务',
  'base.grid.task.batchEndTitle': '结束 {count} 条任务的领取？',
  'base.grid.task.batchEndMessage': '改状态会通知原领取对话并拒绝它们之后的提交。撤销会恢复格值，不会重新领取。',
  'base.grid.task.batchEndConfirm': '结束领取并修改',
  'base.grid.task.batchCancelled': '已取消修改。',
  'base.grid.task.statusChangeTitle': '改为「{status}」· {claimant} 正在做',
  'base.grid.task.statusChangeMessage': '改状态会结束这次领取。原领取的对话会收到通知，之后的提交会被拒绝。',
  'base.grid.task.statusChangeConfirm': '改为「{status}」',
  'base.grid.task.statusChangeCleared': '清空状态',
  'base.grid.task.stopActiveRun': '如果它正在回复，同时停下',
  'base.grid.task.cancel': '取消',
  'base.grid.task.back': '返回',
  'base.grid.task.returnNoteLabel': '退回意见',
  'base.grid.task.returnNotePlaceholder': '可填写退回原因或修改要求。',
  'base.grid.task.returnNoteHint': '下一位领取任务的 Agent 将收到退回意见。',
  'base.grid.task.returnConfirm': '确认退回',
  'base.grid.task.claimedByOtherConflict': '{claimant} 已先行处理此任务：{reason}',
  'base.grid.task.actionFailed': '任务操作未完成：{reason}',
  'base.grid.task.clearNoticeAria': '关闭任务提示',
  'base.grid.task.notesHeading': '审核意见',
  'base.grid.task.noteKindReturn': '退回意见',
  'base.grid.task.noteKindSubmit': '交付说明',
  'base.grid.task.noteKindRelease': '交接说明',
  'base.grid.task.noteKindApprove': '通过说明',
  'base.grid.task.outputChanged': '交付后有修改',
  'base.grid.task.outputChangedHint': '交付后，产出文档有修改，请核对交付说明。',
  'base.grid.task.outputChangedHintNamed': '交付后，{names}有修改，请核对交付说明。',
  'base.grid.task.outputDocumentName': '「{name}」',
  'base.grid.task.outputDocumentSeparator': '、',
  'base.grid.task.notesExpandMore': '展开其余 {count} 条',
  'base.grid.task.notesCollapse': '收起历史记录',
} as const;

export type TaskMessageKey = keyof typeof TASK_MESSAGES_ZH;

export const TASK_MESSAGES_EN: Readonly<Record<TaskMessageKey, string>> = {
  'base.grid.task.claimEnd.reclaim': 'You moved “{title}” back to To Do. The agent’s claim has ended.',
  'base.grid.task.claimEnd.cancel': 'You canceled “{title}”. The agent’s claim has ended.',
  'base.grid.task.claimEnd.status': 'You changed the status of “{title}” to “{status}”. The agent’s claim has ended.',
  'base.grid.task.claimEnd.cleared': 'You cleared the status of “{title}”. The agent’s claim has ended.',
  'base.grid.task.headerLabel': 'Task & review',
  'base.grid.task.sectionTitle': 'Task collaboration',
  'base.grid.task.claimantLabel': 'Claimed by',
  'base.grid.task.unclaimed': 'Unclaimed',
  'base.grid.task.claimedBy': '{claimant}',
  'base.grid.task.claimedByOther': 'Claimed by {claimant}',
  'base.grid.task.lastActivityLabel': 'Last activity',
  'base.grid.task.noActivity': 'No activity',
  'base.grid.task.deliveredByLabel': 'Delivered by',
  'base.grid.task.claimedAtLabel': 'Claimed',
  'base.grid.task.deliveredAtLabel': 'Delivered',
  'base.grid.task.openConversation': 'Open conversation',
  'base.grid.task.untitledConversation': 'Conversation',
  'base.grid.task.handlerInConversation': '{agent} · {conversation}',
  'base.grid.task.handlerDelivered': '{agent} delivered',
  'base.grid.task.actionReclaim': 'Move to To Do',
  'base.grid.task.actionCancelTask': 'Cancel task',
  'base.grid.task.actionApprove': 'Approve',
  'base.grid.task.actionReturn': 'Return',
  'base.grid.task.reclaimTitle': 'Move to To Do',
  'base.grid.task.reclaimTitleClaimed': 'Move to To Do · {claimant} is working on it',
  'base.grid.task.reclaimMessage':
    'The task goes back to To Do and any conversation can claim it. The claiming conversation is notified, and its later submissions will be rejected.',
  'base.grid.task.reclaimConfirm': 'Move to To Do',
  'base.grid.task.cancelTaskTitle': 'Cancel task',
  'base.grid.task.cancelTaskTitleClaimed': 'Cancel task · {claimant} is working on it',
  'base.grid.task.cancelTaskMessage':
    'The task is marked as canceled and can no longer be claimed. The claiming conversation is notified, and its later submissions will be rejected.',
  'base.grid.task.cancelTaskConfirm': 'Cancel task',
  'base.grid.task.batchEndTitle': 'End claims on {count} tasks?',
  'base.grid.task.batchEndMessage': 'The claiming conversations will be notified and later submissions rejected. Undo restores cell values only. It will not restart claims.',
  'base.grid.task.batchEndConfirm': 'End claims and save',
  'base.grid.task.batchCancelled': 'Changes canceled.',
  'base.grid.task.statusChangeTitle': 'Change to “{status}” · {claimant} is working on it',
  'base.grid.task.statusChangeMessage':
    'Changing the status ends this claim. The claiming conversation is notified, and its later submissions will be rejected.',
  'base.grid.task.statusChangeConfirm': 'Change to “{status}”',
  'base.grid.task.statusChangeCleared': 'Clear status',
  'base.grid.task.stopActiveRun': 'Also stop its current reply',
  'base.grid.task.cancel': 'Cancel',
  'base.grid.task.back': 'Back',
  'base.grid.task.returnNoteLabel': 'Return feedback',
  'base.grid.task.returnNotePlaceholder': 'Enter a reason for returning the task or describe the required changes.',
  'base.grid.task.returnNoteHint': 'The next Agent to claim the task will receive this feedback.',
  'base.grid.task.returnConfirm': 'Return task',
  'base.grid.task.claimedByOtherConflict': 'Updated by {claimant}: {reason}',
  'base.grid.task.actionFailed': 'Task action failed: {reason}',
  'base.grid.task.clearNoticeAria': 'Dismiss task notice',
  'base.grid.task.notesHeading': 'Review notes',
  'base.grid.task.noteKindReturn': 'Return note',
  'base.grid.task.noteKindSubmit': 'Delivery note',
  'base.grid.task.noteKindRelease': 'Handoff note',
  'base.grid.task.noteKindApprove': 'Approval note',
  'base.grid.task.outputChanged': 'Edited after delivery',
  'base.grid.task.outputChangedHint': 'An output document changed after delivery. Check it against the delivery note.',
  'base.grid.task.outputChangedHintNamed': 'After delivery, {names} changed. Check against the delivery note.',
  'base.grid.task.outputDocumentName': '“{name}”',
  'base.grid.task.outputDocumentSeparator': ', ',
  'base.grid.task.notesExpandMore': 'Show {count} more',
  'base.grid.task.notesCollapse': 'Collapse older notes',
};

export function formatTaskMessage(
  translate: GridTranslateFn | undefined,
  key: TaskMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate ? translate(key) : key;
  const template = fromHost && fromHost !== key ? fromHost : TASK_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

export const defaultTaskTranslate: GridTranslateFn = key => {
  if (Object.prototype.hasOwnProperty.call(TASK_MESSAGES_ZH, key)) {
    return TASK_MESSAGES_ZH[key as TaskMessageKey];
  }
  return defaultGridMessageTranslate(key);
};
