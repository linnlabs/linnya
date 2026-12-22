import type { BaseWindowRow } from './rowWindow';

/**
 * 人对任务的界面动作。`reclaim` 是“放回待办”，`cancel` 是“取消任务”：产品里只有状态，
 * 两者都只是把进行中的任务改到对应状态，并同时结束对话的领取。内部名沿用 reclaim 以兼容已存的审核记录。
 */
export type BaseGridTaskActionKind = 'reclaim' | 'cancel' | 'approve' | 'return';

export type BaseGridTaskNoteKind = 'return' | 'submit' | 'approve' | 'release';

export interface BaseGridTaskNoteEntry {
  readonly id: string;
  readonly kind: BaseGridTaskNoteKind;
  readonly note: string;
  /** 旧活动没有记录时间，保留为空以免把升级时间当成活动时间。 */
  readonly createdAt: number | null;
  /** 后端按对话身份区分留言者；外部执行者归入 Agent。内联样例可省略。 */
  readonly authorKind?: 'user' | 'agent';
  /** 仅展示真实名称，用户和未登记名称的 Agent 均为空。 */
  readonly authorLabel?: string | null;
}

export interface BaseGridTaskActionState {
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly disabledReason?: string;
}

export interface BaseGridTaskHandler {
  readonly kind: 'claimed' | 'delivered';
  /** 受管 Agent 在项目目录里的显示名，或外部 Agent 自报的名称；都没有时为 null。 */
  readonly agentLabel: string | null;
  /** 由外部 Agent 执行。没有自报名称时界面按当前语言写“外部 Agent”。 */
  readonly external?: true;
  readonly conversationId: string;
  /** 对话标题；对话已删除或不在本项目时为 null，界面改用“对话”。 */
  readonly conversationTitle: string | null;
  /** 领取、接手或交付的时刻（Unix 毫秒）；早期交接记录没有时刻时为 null。 */
  readonly at: number | null;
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
  /**
   * 谁在哪个对话里做这条任务：进行中时是当前领取，交付后是最近一次交付。
   * 同名 Agent（例如两个都叫“Linnya Agent”的写手）只能靠对话区分，交付后人也要能回到那个对话看过程。
   */
  readonly handler?: BaseGridTaskHandler;
  /**
   * 只在待审核时投影，版本比较留在后端。documentIds 供窗口订阅定位；
   * changedDocumentIds 是其中交付后被改过的文档（沿用 documentIds 的顺序），界面据此说清是哪几份，
   * “有没有修改”由它是否为空推出，不另存一个布尔值。
   */
  readonly reviewOutputs?: {
    readonly documentIds: readonly string[];
    readonly changedDocumentIds: readonly string[];
  };
  readonly notes?: readonly BaseGridTaskNoteEntry[];
  readonly actions: {
    /** 界面审核能力由数据源显式交付，旧数据源可省略。 */
    readonly reclaim?: BaseGridTaskActionState;
    /** 状态列有“取消”类别的选项时才显示。 */
    readonly cancel?: BaseGridTaskActionState;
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
  /** 只对放回待办和取消任务有效：结束领取时是否同时停掉原对话当前的回复。 */
  readonly stopActiveRun?: boolean;
}

/**
 * 人结束对话领取时随撤回一起交给 Host 的选项。
 * Host 把通知送进原领取对话（运行中在下一批工具做完后，空闲时在下一次回复开始时），
 * 并要求 Renderer 授权与后端提交带同一份选项，所以两端必须原样转交，不能各自重拼文案。
 */
export interface BaseClaimEndOptions {
  readonly notice: string;
  readonly stopActiveRun: boolean;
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
  /** 可选：打开领取或交付这条任务的对话（在表所属项目里打开），返回是否真的打开了；未提供时界面只显示对话名。 */
  readonly openConversation?: (conversationId: string) => Promise<boolean>;
}
