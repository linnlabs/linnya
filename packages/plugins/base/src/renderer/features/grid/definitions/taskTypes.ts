import type {
  BaseGridTaskActionKind,
  BaseGridTaskActionReceipt as SharedBaseGridTaskActionReceipt,
  BaseGridTaskActionRequest,
  BaseGridTaskActionState,
  BaseGridTaskPort as SharedBaseGridTaskPort,
  BaseGridTaskRowState as SharedBaseGridTaskRowState,
  BaseWindowRow,
} from '@plugin/base/shared';

export const BASE_GRID_TASK_ACTION_COLUMN_WIDTH = 344;

export type {
  BaseGridTaskActionKind,
  BaseGridTaskActionRequest,
  BaseGridTaskActionState,
};

/** 界面上由人执行的三类任务动作：收回、通过、退回。领取/提交/释放仅由对话里的 Agent 执行。 */
export type BaseGridHumanTaskActionKind = 'reclaim' | 'approve' | 'return';

export type BaseGridTaskNoteKind = 'return' | 'submit';

/**
 * 详情面板展示的任务审核/交付说明条目。
 */
export interface BaseGridTaskNoteEntry {
  readonly id: string;
  readonly kind: BaseGridTaskNoteKind;
  readonly note: string;
  /** 活动时间戳（Unix 毫秒），用于按时间倒序排列。 */
  readonly createdAt: number | null;
  /** 可选：填写者名称（如领取该任务的 Agent 或审核人）。 */
  readonly authorLabel?: string | null;
}

/**
 * 兼容共享 `BaseGridTaskRowState` 的渲染端行投影；当端口额外提供 `notes` 时详情面板自动展示。
 */
export interface BaseGridTaskRowState extends SharedBaseGridTaskRowState {
  readonly notes?: readonly BaseGridTaskNoteEntry[];
}

export type BaseGridTaskActionReceipt =
  | {
      readonly ok: true;
      readonly version: number;
      readonly rowState?: BaseGridTaskRowState;
    }
  | Extract<SharedBaseGridTaskActionReceipt, { readonly ok: false }>;

/**
 * 兼容共享 `BaseGridTaskPort` 的渲染端任务端口；不改动共享定义即可向后兼容 `notes` / `readNotes`。
 */
export interface BaseGridTaskPort extends SharedBaseGridTaskPort {
  readonly getRowState: (row: BaseWindowRow) => BaseGridTaskRowState | null;
  readonly executeAction?: (
    request: BaseGridTaskActionRequest
  ) => Promise<BaseGridTaskActionReceipt>;
  /** 可选：按行异步读取退回意见与交付说明历史，供详情面板倒序展示与折叠。 */
  readonly readNotes?: (
    containerId: string,
    rowId: string
  ) => Promise<readonly BaseGridTaskNoteEntry[]>;
}
