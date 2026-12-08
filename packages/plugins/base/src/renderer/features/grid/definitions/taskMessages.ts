import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from './gridMessages';

/**
 * 任务表协作界面文案键与中英文默认值（仅保留人工收回、通过、退回与交接说明记录）。
 */
export const TASK_MESSAGES_ZH = {
  'base.grid.task.headerLabel': '协作与审核',
  'base.grid.task.sectionTitle': '任务协作',
  'base.grid.task.claimantLabel': '领取者',
  'base.grid.task.unclaimed': '未领取',
  'base.grid.task.claimedBy': '{claimant}',
  'base.grid.task.claimedByOther': '已由 {claimant} 领取',
  'base.grid.task.lastActivityLabel': '最近活动',
  'base.grid.task.noActivity': '暂无活动',
  'base.grid.task.actionReclaim': '收回',
  'base.grid.task.actionApprove': '通过',
  'base.grid.task.actionReturn': '退回',
  'base.grid.task.reclaimTitle': '任务收回',
  'base.grid.task.reclaimTitleClaimed': '任务收回 · {claimant}',
  'base.grid.task.reclaimMessage': '收回后任务将回到待办状态，原领取者之后的提交会被拒绝。',
  'base.grid.task.reclaimConfirm': '确认收回',
  'base.grid.task.cancel': '取消',
  'base.grid.task.returnNoteLabel': '退回意见',
  'base.grid.task.returnNotePlaceholder': '可填写退回原因或修改要求。',
  'base.grid.task.returnNoteHint': '下一位领取任务的 Agent 将收到退回意见。',
  'base.grid.task.returnConfirm': '确认退回',
  'base.grid.task.claimedByOtherConflict': '{claimant} 已先行处理此任务：{reason}',
  'base.grid.task.actionFailed': '任务操作未完成：{reason}',
  'base.grid.task.clearNoticeAria': '关闭任务提示',
  'base.grid.task.notesHeading': '交付说明与退回意见',
  'base.grid.task.noteKindReturn': '退回意见',
  'base.grid.task.noteKindSubmit': '交付说明',
  'base.grid.task.notesExpandMore': '展开其余 {count} 条',
  'base.grid.task.notesCollapse': '收起历史记录',
} as const;

export type TaskMessageKey = keyof typeof TASK_MESSAGES_ZH;

export const TASK_MESSAGES_EN: Readonly<Record<TaskMessageKey, string>> = {
  'base.grid.task.headerLabel': 'Task & review',
  'base.grid.task.sectionTitle': 'Task collaboration',
  'base.grid.task.claimantLabel': 'Claimed by',
  'base.grid.task.unclaimed': 'Unclaimed',
  'base.grid.task.claimedBy': '{claimant}',
  'base.grid.task.claimedByOther': 'Claimed by {claimant}',
  'base.grid.task.lastActivityLabel': 'Last activity',
  'base.grid.task.noActivity': 'No activity',
  'base.grid.task.actionReclaim': 'Reclaim',
  'base.grid.task.actionApprove': 'Approve',
  'base.grid.task.actionReturn': 'Return',
  'base.grid.task.reclaimTitle': 'Task reclamation',
  'base.grid.task.reclaimTitleClaimed': 'Task reclamation · {claimant}',
  'base.grid.task.reclaimMessage':
    'Reclaiming moves this task back to To Do. Future submissions from the previous claimant will be rejected.',
  'base.grid.task.reclaimConfirm': 'Reclaim',
  'base.grid.task.cancel': 'Cancel',
  'base.grid.task.returnNoteLabel': 'Return feedback',
  'base.grid.task.returnNotePlaceholder': 'Enter a reason for returning the task or describe the required changes.',
  'base.grid.task.returnNoteHint': 'The next Agent to claim the task will receive this feedback.',
  'base.grid.task.returnConfirm': 'Return task',
  'base.grid.task.claimedByOtherConflict': 'Updated by {claimant}: {reason}',
  'base.grid.task.actionFailed': 'Task action failed: {reason}',
  'base.grid.task.clearNoticeAria': 'Dismiss task notice',
  'base.grid.task.notesHeading': 'Delivery & return notes',
  'base.grid.task.noteKindReturn': 'Return note',
  'base.grid.task.noteKindSubmit': 'Delivery note',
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
