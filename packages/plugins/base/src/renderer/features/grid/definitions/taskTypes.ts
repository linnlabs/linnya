export const BASE_GRID_TASK_ACTION_COLUMN_WIDTH = 344;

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

/** 界面上由人执行的三类任务动作。 */
export type BaseGridHumanTaskActionKind = 'reclaim' | 'approve' | 'return';
