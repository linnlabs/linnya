import type { ConversationActivityList, ConversationExternalSender } from '@app/schemas';
import type {
  ConversationAttentionNotification,
  ConversationAttentionSettings,
  ConversationAttentionSettingsSetRequest,
} from '@app/schemas/conversation-attention';
import type { ConversationDecisions } from '../../conversation-decisions';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';

export interface ConversationAttentionSettingsPort {
  read(): ConversationAttentionSettings;
  write(request: ConversationAttentionSettingsSetRequest): ConversationAttentionSettings;
}

/** 单个窗口当前的焦点与可见对话状态；由 Renderer 如实上报。 */
export interface ConversationAttentionVisibilityState {
  readonly windowFocused: boolean;
  readonly visibleConversationId: string | null;
}

export interface ConversationAttentionVisibilityTracker {
  report(sessionKey: string, state: ConversationAttentionVisibilityState): void;
  remove(sessionKey: string): void;
  isConversationVisible(conversationId: string): boolean;
}

/** BackendRuntimeOwner 持有的通知控制面，供 Backend Renderer Requests 与停机收口复用。 */
export interface ConversationAttentionControl {
  readonly settings: ConversationAttentionSettingsPort;
  readonly visibility: ConversationAttentionVisibilityTracker;
  readonly dispose: () => void;
}

export interface ConversationAttentionMeta {
  readonly conversationId: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly conversationTitle: string | null;
}

export interface ConversationAttentionPorts {
  /** 全工作区非空闲对话的运行状态，与侧栏读的是同一份事实。 */
  readonly listActivities: () => Promise<ConversationActivityList>;
  /** 读取该前台根运行及其子运行当前仍在等用户回复的命令审批请求编号。 */
  readonly readPendingApprovalIds: (conversationId: string, runId: string) => readonly string[];
  /** 读取运行当前挂起的交互编号（如 ask / 方案确认）；缺少时返回 null。 */
  readonly readPendingInteractionId: (runId: string) => string | null;
  /** 根运行由外部入口发起时返回登记的发件人；其他来源返回 null。 */
  readonly readExternalSender: (runId: string) => ConversationExternalSender | null;
  /** 判断本次运行是否由定时任务发起（用户后来在同一对话追问产生的新运行返回 false）。 */
  readonly isScheduledRun: (runId: string) => boolean;
  readonly delegations: Pick<ConversationDelegationReader, 'findByConversation'>;
  /** 全工作区归用户处理、仍待答的卡；等主控处理的不在内。 */
  readonly decisions: Pick<ConversationDecisions, 'listAwaitingUser'>;
  /** 对话已删除时返回 null；用于补全项目名与对话标题。 */
  readonly readConversationMeta: (conversationId: string) => Promise<ConversationAttentionMeta | null>;
  /** 读取“需要你处理时发送通知”开关；关闭时不发通知，侧栏与工作台标记照常保留。 */
  readonly isEnabled: () => boolean;
  /** 判断用户当前是否在聚焦窗口中实际看着这段对话。 */
  readonly isConversationVisible: (conversationId: string) => boolean;
  readonly notify: (notification: ConversationAttentionNotification) => Promise<void>;
  readonly logError: (message: string, error: unknown) => void;
}

export interface ConversationAttentionHandle {
  /** 启动基线采样完成；路由开放前等待它，避免把重启前已存在的旧等待当成新等待再发一遍。 */
  readonly ready: Promise<void>;
  readonly dispose: () => void;
}
