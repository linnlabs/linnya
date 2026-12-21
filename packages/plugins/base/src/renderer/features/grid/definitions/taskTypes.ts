/**
 * 表尾“执行与审核”列的宽度：放得下“Agent 已交付”加“通过、退回”两个按钮。
 * 进行中的行悬停时按钮更宽，由左侧文字省略让位，不为它加宽整列。
 */
export const BASE_GRID_TASK_ACTION_COLUMN_WIDTH = 264;

export type {
  BaseGridTaskActionKind,
  BaseGridTaskActionReceipt,
  BaseGridTaskActionRequest,
  BaseGridTaskActionState,
  BaseGridTaskNoteEntry,
  BaseGridTaskNoteKind,
  BaseGridTaskPort,
  BaseGridTaskRowState,
} from '@plugin/base/shared';

/** 界面上由人执行的任务动作。放回待办与取消任务都需要二次确认。 */
export type BaseGridHumanTaskActionKind = 'reclaim' | 'cancel' | 'approve' | 'return';
