export const BASE_GRID_TASK_ACTION_COLUMN_WIDTH = 368;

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
