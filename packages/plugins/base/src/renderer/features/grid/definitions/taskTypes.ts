import type { BaseWindowRow } from '@plugin/base/shared';

export const BASE_GRID_TASK_ACTION_COLUMN_WIDTH = 344;

export type BaseGridTaskActionKind = 'claim' | 'submit' | 'release';

export interface BaseGridTaskActionState {
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly disabledReason?: string;
}

/**
 * 单行任务运行态投影：全部由宿主或后端端口交付，界面只负责展示与派发，不在前端判断任务状态机或权限规则。
 */
export interface BaseGridTaskRowState {
  readonly rowId: string;
  /** 领取者展示名；未领取时为 null。 */
  readonly claimantLabel: string | null;
  /** 是否由当前操作者之外的他人或对话领取。 */
  readonly claimedByOther?: boolean;
  /** 最近活动时间戳（Unix 毫秒），无活动时为 null。 */
  readonly lastActivityAt: number | null;
  readonly actions: {
    readonly claim: BaseGridTaskActionState;
    readonly submit: BaseGridTaskActionState;
    readonly release: BaseGridTaskActionState;
  };
}

export interface BaseGridTaskActionRequest {
  readonly containerId: string;
  readonly rowId: string;
  readonly version: number;
  readonly action: BaseGridTaskActionKind;
  readonly note?: string;
}

export type BaseGridTaskActionReceipt =
  | {
      readonly ok: true;
      readonly version: number;
      readonly rowState?: BaseGridTaskRowState;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly claimedByLabel?: string;
    };

export interface BaseGridTaskPort {
  /** 同步读取当前行的任务协作投影，供十万行虚拟列表零阻塞渲染。 */
  readonly getRowState: (row: BaseWindowRow) => BaseGridTaskRowState | null;
  /** 可选：调用后端端口执行领取、提交或释放；未提供时界面仍派发事件交由宿主接管。 */
  readonly executeAction?: (
    request: BaseGridTaskActionRequest
  ) => Promise<BaseGridTaskActionReceipt>;
}
