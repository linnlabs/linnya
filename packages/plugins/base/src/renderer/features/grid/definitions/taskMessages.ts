import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from './gridMessages';

/**
 * 任务表协作界面文案键与中英文默认值；主线可将本表键名登记进共享 localization/messages.ts。
 */
export const TASK_MESSAGES_ZH = {
  'base.grid.task.headerLabel': '领取与操作',
  'base.grid.task.sectionTitle': '任务协作',
  'base.grid.task.claimantLabel': '领取者',
  'base.grid.task.unclaimed': '未领取',
  'base.grid.task.claimedBy': '{claimant}',
  'base.grid.task.claimedByOther': '已由 {claimant} 领取',
  'base.grid.task.lastActivityLabel': '最近活动',
  'base.grid.task.noActivity': '暂无活动',
  'base.grid.task.actionClaim': '领取',
  'base.grid.task.actionSubmit': '提交',
  'base.grid.task.actionRelease': '释放',
  'base.grid.task.submitNotePlaceholder': '交付说明（可选）…',
  'base.grid.task.claimConflict': '争领失败（{claimant} 已领取）：{reason}',
  'base.grid.task.actionFailed': '任务操作未完成：{reason}',
  'base.grid.task.clearNoticeAria': '关闭任务提示',
} as const;

export type TaskMessageKey = keyof typeof TASK_MESSAGES_ZH;

export const TASK_MESSAGES_EN: Readonly<Record<TaskMessageKey, string>> = {
  'base.grid.task.headerLabel': 'Claim & actions',
  'base.grid.task.sectionTitle': 'Task handoff',
  'base.grid.task.claimantLabel': 'Claimed by',
  'base.grid.task.unclaimed': 'Unclaimed',
  'base.grid.task.claimedBy': '{claimant}',
  'base.grid.task.claimedByOther': 'Claimed by {claimant}',
  'base.grid.task.lastActivityLabel': 'Last activity',
  'base.grid.task.noActivity': 'No activity',
  'base.grid.task.actionClaim': 'Claim',
  'base.grid.task.actionSubmit': 'Submit',
  'base.grid.task.actionRelease': 'Release',
  'base.grid.task.submitNotePlaceholder': 'Delivery note (optional)…',
  'base.grid.task.claimConflict': 'Claim failed ({claimant} claimed first): {reason}',
  'base.grid.task.actionFailed': 'Task action failed: {reason}',
  'base.grid.task.clearNoticeAria': 'Dismiss task notice',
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
