export type ConversationContentPhase =
  | 'draft'
  | 'history-loading'
  | 'history-unavailable'
  | 'ready'
  | 'ready-empty';

export interface ResolveConversationContentPhaseInput {
  activeConversationId: string | null;
  selectedConversationId: string | null;
  isHistoryReplayLoading: boolean;
  /** 当前对话的历史在本次运行读不到（后端重建失败），不是加载中。 */
  isHistoryUnavailable: boolean;
  hasRenderableSourceMessages: boolean;
  hasRenderableItems: boolean;
}

export function isConversationHistoryPendingPhase(phase: ConversationContentPhase): boolean {
  return phase === 'history-loading';
}

/**
 * 输入框在历史还没交付时保持禁用。无法显示的对话沿用加载时的禁用：
 * 在看不到前文的对话里继续发送，新消息会和“无法显示”的说明混在一起。
 */
export function isConversationComposerLockedPhase(phase: ConversationContentPhase): boolean {
  return phase === 'history-loading' || phase === 'history-unavailable';
}

/**
 * Surface 只在需要真实会话内容树时挂载 Host。
 *
 * history-loading / history-unavailable 必须挂载 Host，在正文位置承载加载骨架或无法显示的说明；
 * draft / ready-empty 则由 Surface 展示可输入空态。这个边界保证 virtualizer、Teleport 与滚动 observer 同进同退。
 */
export function shouldMountConversationHost(phase: ConversationContentPhase): boolean {
  return phase === 'history-loading' || phase === 'history-unavailable' || phase === 'ready';
}

/**
 * 对话内容生命周期的唯一判定入口。
 *
 * 为什么这里同时看 source message 和 render item：
 * 历史窗口加载期间不展示“半 ready”预览态。窗口 ready 后再由消费方读取 window ∪ live
 * 合成视图，避免 loading 壳和可渲染数据源各自发明生命周期口径。
 */
export function resolveConversationContentPhase(
  input: ResolveConversationContentPhaseInput,
): ConversationContentPhase {
  const currentConversationId = input.activeConversationId ?? input.selectedConversationId;

  if (!currentConversationId) {
    return 'draft';
  }

  // 先于加载判断：重新打开同一对话、窗口还没开始重读时继续显示说明；也先于内容判断，否则会落到新对话空态。
  if (input.isHistoryUnavailable) {
    return 'history-unavailable';
  }

  const hasRenderableContent = input.hasRenderableSourceMessages && input.hasRenderableItems;

  if (input.isHistoryReplayLoading) {
    return 'history-loading';
  }

  return hasRenderableContent ? 'ready' : 'ready-empty';
}
