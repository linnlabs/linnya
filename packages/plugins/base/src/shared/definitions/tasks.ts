import type { BaseWindowRow } from './rowWindow';

export type BaseGridTaskActionKind = 'reclaim' | 'approve' | 'return';

export type BaseGridTaskNoteKind = 'return' | 'submit';

export interface BaseGridTaskNoteEntry {
  readonly id: string;
  readonly kind: BaseGridTaskNoteKind;
  readonly note: string;
  /** 旧活动没有记录时间，保留为空以免把升级时间当成活动时间。 */
  readonly createdAt: number | null;
  readonly authorLabel?: string | null;
}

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
  readonly notes?: readonly BaseGridTaskNoteEntry[];
  readonly actions: {
    /** 旧数据源可附带对话状态，界面不能执行这些交接动作。 */
    readonly claim?: BaseGridTaskActionState;
    readonly submit?: BaseGridTaskActionState;
    readonly release?: BaseGridTaskActionState;
    /** 界面审核能力由数据源显式交付，旧数据源可省略。 */
    readonly reclaim?: BaseGridTaskActionState;
    readonly approve?: BaseGridTaskActionState;
    readonly return?: BaseGridTaskActionState;
  };
}

export interface BaseGridTaskActionRequest {
  readonly containerId: string;
  readonly rowId: string;
  readonly version: number;
  readonly action: BaseGridTaskActionKind;
  /** 退回需要非空意见，下一次领取时交给执行者。 */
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
  /** 打开详情才读取该行的历史，避免虚拟窗口重复携带整段交接记录。 */
  readonly readNotes?: (containerId: string, rowId: string) => Promise<readonly BaseGridTaskNoteEntry[]>;
  /** 可选：调用后端端口执行版本化的交接或审核；未提供时界面仍派发事件交由宿主接管。 */
  readonly executeAction?: (
    request: BaseGridTaskActionRequest
  ) => Promise<BaseGridTaskActionReceipt>;
}
