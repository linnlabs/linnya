import type { ConversationUserMessagePayload } from '@app/schemas';
import type {
  AnswerMessage,
  BaseMessage,
  HistorySummaryMessage,
  SummarizationProgressMessage,
  ThoughtMessage,
  ToolCallMessage,
  UserMessage,
} from '../../types';
import type { MergeWindowAndLiveResult, WindowMessageRow } from '../definitions/messageWindow';
import {
  isConversationPerfEnabled,
  publishConversationPerf,
  readConversationPerfNowMs,
} from '../../shared/observability/conversationPerf';
import {
  findWindowLiveMessageConflictForPair,
} from './windowLiveMessageAdmission';

interface IndexedWindowRow {
  readonly row: WindowMessageRow;
  readonly index: number;
}

export interface MergeWindowAndLiveMessagesOptions {
  readonly hasMoreBefore?: boolean;
  readonly hasMoreAfter?: boolean;
  /** 当前窗口已在无 reader 的同一 transport 代次完成正式同步。 */
  readonly preferDurableTools?: boolean;
}

export function mergeWindowAndLiveMessages(
  windowRows: readonly WindowMessageRow[],
  liveMessages: readonly BaseMessage[],
  options: MergeWindowAndLiveMessagesOptions = {},
): MergeWindowAndLiveResult {
  const shouldRecordPerf = isConversationPerfEnabled();
  const startedAt = shouldRecordPerf ? readConversationPerfNowMs() : 0;
  const sortedRows = [...windowRows].sort((left, right) => left.sortSeq - right.sortSeq);
  const byMessageId = new Map<string, IndexedWindowRow>();

  sortedRows.forEach((row, index) => {
    byMessageId.set(row.message.id, { row, index });
  });
  const committedSummaryIds = new Set<string>();
  for (const row of sortedRows) {
    if (row.message.type === 'history_summary') committedSummaryIds.add(row.message.id);
  }
  for (const message of liveMessages) {
    if (message.type === 'history_summary') committedSummaryIds.add(message.id);
  }

  const mergedMessages = sortedRows.map(row => row.message);
  /** 还不知道该放在哪一行之前的 live-only 消息；遇到下一条窗口里有的消息时才定下来。 */
  let liveOnly: BaseMessage[] = [];
  const liveOnlyBefore = new Map<number, BaseMessage[]>();
  const conflicts: MergeWindowAndLiveResult['conflicts'][number][] = [];

  for (const live of liveMessages) {
    if (isCompletedProgressResolvedBySummary(live, committedSummaryIds)) {
      continue;
    }
    const match = byMessageId.get(live.id);
    if (!match) {
      liveOnly.push(live);
      continue;
    }
    if (liveOnly.length > 0) {
      // 排在窗口第一行之前的，属于还没加载的更早历史，往前翻页时会读到。
      if (match.index > 0 || options.hasMoreBefore !== true) {
        liveOnlyBefore.set(match.index, [...(liveOnlyBefore.get(match.index) ?? []), ...liveOnly]);
      }
      liveOnly = [];
    }

    const conflict = findWindowLiveMessageConflictForPair(match.row.message, live);
    if (conflict) {
      conflicts.push(conflict);
      continue;
    }

    mergedMessages[match.index] = mergeWindowMessageWithLivePatch(match.row.message, live, options);
  }

  /**
   * 窗口刷新时会跳过收起轮次的过程行，而实时投影仍留着它们。这些行要按实时列表自己的先后放回原处：
   * 一律接到末尾的话，前一轮的过程会落进后面那一轮。
   *
   * 走到这里还没放下的，是比窗口更新的尾部。当历史窗口尾部不是会话真实尾部时，它们与窗口之间存在
   * 一段未加载消息，只能让 live 覆盖窗口内已有行，不能接到窗口尾部伪造成连续列表。
   */
  const messages = liveOnlyBefore.size === 0
    ? mergedMessages
    : mergedMessages.flatMap((message, index) => [...(liveOnlyBefore.get(index) ?? []), message]);
  const tailMessages = options.hasMoreAfter === true ? [] : liveOnly;

  const result = {
    rows: sortedRows,
    messages: [...messages, ...tailMessages],
    conflicts,
  };
  if (shouldRecordPerf) {
    publishConversationPerf({
      kind: 'window-prepend',
      phase: 'merge',
      durationMs: readConversationPerfNowMs() - startedAt,
      details: {
        windowRowCount: windowRows.length,
        liveMessageCount: liveMessages.length,
        outputMessageCount: result.messages.length,
        hasMoreAfter: options.hasMoreAfter === true,
      },
    });
  }
  return result;
}

/**
 * realtime progress 与 durable summary 拥有不同 message ID；恢复合成必须使用 end 明确
 * 记录的 fact ID 关联，不能按“同 run 最近一条摘要”猜测，否则同一 run 多次压缩会串线。
 */
function isCompletedProgressResolvedBySummary(
  message: BaseMessage,
  committedSummaryIds: ReadonlySet<string>,
): boolean {
  return message.type === 'summarization_progress'
    && message.metadata.summary.status === 'completed'
    && committedSummaryIds.has(message.metadata.summary.historySummaryId);
}

function mergeWindowMessageWithLivePatch(
  windowMessage: BaseMessage,
  livePatch: BaseMessage,
  options: MergeWindowAndLiveMessagesOptions,
): BaseMessage {
  /**
   * 中文说明：
   * - window 持有完整历史实体，live 只持有当前 transport 到达的增量字段；
   * - tool_output 不能用空 live 实体覆盖问卷的 args，否则提交后会退化为“暂无问题”；
   * - window 与 live 必须使用相同 message_id；身份不一致属于投影合同错误，禁止按业务字段猜测合并。
   */
  switch (windowMessage.type) {
    case 'user_input':
      if (livePatch.type !== 'user_input') return windowMessage;
      return mergeUserMessage(windowMessage, livePatch);
    case 'thought':
      if (livePatch.type !== 'thought') return windowMessage;
      return mergeThoughtMessage(windowMessage, livePatch);
    case 'tool_calls':
      if (livePatch.type !== 'tool_calls') return windowMessage;
      return mergeToolMessage(windowMessage, livePatch, options.preferDurableTools === true);
    case 'final_answer':
    case 'tool_preamble':
    case 'partial_answer':
      if (!isAnswerMessage(livePatch)) return windowMessage;
      return mergeAnswerMessage(windowMessage, livePatch);
    case 'context_injection':
      // 开启一轮的提醒和用户消息一样带着本轮的用量与结算，运行中由实时一侧补上。
      if (livePatch.type !== 'context_injection' || !livePatch.metadata.opens_turn) return windowMessage;
      return { ...windowMessage, metadata: mergeTurnRootMetadata(windowMessage.metadata, livePatch.metadata) };
    case 'client_notice':
    case 'command_permission_change':
      return windowMessage;
    case 'execution_notice':
      if (livePatch.type !== 'execution_notice') return windowMessage;
      // 同一事实合并仅保留 live 的执行归属；恢复后的旧 waiting 不能覆盖 durable 终态。
      if (windowMessage.metadata.retry?.updated_at === livePatch.metadata.retry?.updated_at
        && windowMessage.metadata.retry?.status === livePatch.metadata.retry?.status) {
        return { ...windowMessage, metadata: { ...windowMessage.metadata,
          ...(livePatch.metadata.execution_id ? { execution_id: livePatch.metadata.execution_id } : {}) } };
      }
      return (windowMessage.metadata.retry?.updated_at ?? windowMessage.timestamp)
        >= (livePatch.metadata.retry?.updated_at ?? livePatch.timestamp)
        ? windowMessage : livePatch;
    case 'history_summary':
      if (livePatch.type !== 'history_summary') return windowMessage;
      return mergeHistorySummaryMessage(windowMessage, livePatch);
    case 'summarization_progress':
      if (livePatch.type !== 'summarization_progress') return windowMessage;
      return mergeSummarizationProgressMessage(windowMessage, livePatch);
  }
}

function mergeCommonFields<Message extends BaseMessage>(
  windowMessage: Message,
  livePatch: Message,
  preferWindowSealedSnapshot = false,
): Pick<Message, 'id' | 'content' | 'attachments' | 'timestamp' | 'citationDependencies'> {
  const useLiveContent = !preferWindowSealedSnapshot && livePatch.content.length > 0;
  const citationDependencies = preferWindowSealedSnapshot
    ? windowMessage.citationDependencies
    : useLiveContent
      ? livePatch.citationDependencies
      : windowMessage.citationDependencies;
  return {
    id: windowMessage.id,
    content: useLiveContent ? livePatch.content : windowMessage.content,
    attachments: livePatch.attachments ?? windowMessage.attachments,
    timestamp: livePatch.timestamp,
    ...(citationDependencies ? { citationDependencies } : {}),
  };
}

function mergeUserMessage(windowMessage: UserMessage, livePatch: UserMessage): UserMessage {
  return {
    ...mergeCommonFields(windowMessage, livePatch),
    role: 'user',
    type: 'user_input',
    metadata: mergeTurnRootMetadata(windowMessage.metadata ?? {}, livePatch.metadata ?? {}),
  };
}

/**
 * 一轮的结算写在开启它的消息上，等用户回答时先记一次，答完跑完再记一次。在别的窗口作答，或实时连接中途断开时，
 * 本窗口只有前一次，后一次由历史带回来；让旧的盖回去，这一轮就一直显示成还在等回答。
 */
function mergeTurnRootMetadata<T extends Pick<ConversationUserMessagePayload, 'agent_work'>>(durable: T, live: T): T {
  const settledLater = durable.agent_work !== undefined && live.agent_work !== undefined
    && durable.agent_work.ended_at > live.agent_work.ended_at;
  return settledLater ? { ...live, ...durable } : { ...durable, ...live };
}

function mergeThoughtMessage(windowMessage: ThoughtMessage, livePatch: ThoughtMessage): ThoughtMessage {
  return {
    ...mergeCommonFields(
      windowMessage,
      livePatch,
      windowMessage.metadata.is_complete && livePatch.metadata.is_complete,
    ),
    role: 'assistant',
    type: 'thought',
    metadata: { ...windowMessage.metadata, ...livePatch.metadata },
  };
}

function mergeToolMessage(
  windowMessage: ToolCallMessage,
  livePatch: ToolCallMessage,
  preferDurable: boolean,
): ToolCallMessage {
  if (preferDurable || (windowMessage.metadata.status !== 'loading' && livePatch.metadata.status === 'loading')) {
    /**
     * 取消或导航竞态下，SSE 可以在 tool_output 到达前中断，而 durable read model 已经
     * 完成结算；或同一无 reader 代次已完成正式窗口同步。此时不能被陈旧 live loading
     * 覆盖；但 subrun trace 只存在于 live projection，仍需保留给父工具卡展示。
     */
    return {
      id: windowMessage.id,
      role: 'assistant',
      type: 'tool_calls',
      content: windowMessage.content,
      attachments: windowMessage.attachments,
      timestamp: windowMessage.timestamp,
      ...(windowMessage.toolPresentation
        ? { toolPresentation: windowMessage.toolPresentation }
        : {}),
      metadata: {
        ...livePatch.metadata,
        ...windowMessage.metadata,
        subrunTrace: livePatch.metadata.subrunTrace ?? windowMessage.metadata.subrunTrace,
        subrunTraceVersion:
          livePatch.metadata.subrunTraceVersion ?? windowMessage.metadata.subrunTraceVersion,
      },
    };
  }

  return {
    ...mergeCommonFields(windowMessage, livePatch),
    role: 'assistant',
    type: 'tool_calls',
    ...(livePatch.toolPresentation
      ? { toolPresentation: livePatch.toolPresentation }
      : {}),
    metadata: {
      ...windowMessage.metadata,
      ...livePatch.metadata,
    },
  };
}

function isAnswerMessage(message: BaseMessage): message is AnswerMessage {
  return message.type === 'final_answer'
    || message.type === 'tool_preamble'
    || message.type === 'partial_answer';
}

function mergeAnswerMessage(windowMessage: AnswerMessage, livePatch: AnswerMessage): AnswerMessage {
  if (
    windowMessage.metadata.completion_reason !== undefined
    && livePatch.metadata.completion_reason === undefined
  ) {
    /** durable 已看到该 attempt 的 seal，陈旧 live chunk 不能让答案退回流式态。 */
    return windowMessage;
  }

  const common = mergeCommonFields(
    windowMessage,
    livePatch,
    windowMessage.metadata.completion_reason !== undefined
      && livePatch.metadata.completion_reason !== undefined,
  );
  switch (livePatch.type) {
    case 'final_answer':
      return {
        ...common,
        role: 'assistant',
        type: livePatch.type,
        metadata: {
          ...livePatch.metadata,
          final_meta: livePatch.metadata.final_meta ?? windowMessage.metadata.final_meta,
          activity: livePatch.metadata.activity ?? windowMessage.metadata.activity,
          execution_id: livePatch.metadata.execution_id ?? windowMessage.metadata.execution_id,
          merge_key: livePatch.metadata.merge_key ?? windowMessage.metadata.merge_key,
          ui: livePatch.metadata.ui ?? windowMessage.metadata.ui,
          last_seq: livePatch.metadata.last_seq ?? windowMessage.metadata.last_seq,
          seal_source_event_id:
            livePatch.metadata.seal_source_event_id ?? windowMessage.metadata.seal_source_event_id,
        },
      };
    case 'tool_preamble':
      return {
        ...common,
        role: 'assistant',
        type: livePatch.type,
        metadata: {
          ...livePatch.metadata,
          final_meta: livePatch.metadata.final_meta ?? windowMessage.metadata.final_meta,
          activity: livePatch.metadata.activity ?? windowMessage.metadata.activity,
          execution_id: livePatch.metadata.execution_id ?? windowMessage.metadata.execution_id,
          merge_key: livePatch.metadata.merge_key ?? windowMessage.metadata.merge_key,
          ui: livePatch.metadata.ui ?? windowMessage.metadata.ui,
          last_seq: livePatch.metadata.last_seq ?? windowMessage.metadata.last_seq,
          seal_source_event_id:
            livePatch.metadata.seal_source_event_id ?? windowMessage.metadata.seal_source_event_id,
        },
      };
    case 'partial_answer':
      return {
        ...common,
        role: 'assistant',
        type: livePatch.type,
        metadata: {
          ...livePatch.metadata,
          final_meta: livePatch.metadata.final_meta ?? windowMessage.metadata.final_meta,
          activity: livePatch.metadata.activity ?? windowMessage.metadata.activity,
          execution_id: livePatch.metadata.execution_id ?? windowMessage.metadata.execution_id,
          merge_key: livePatch.metadata.merge_key ?? windowMessage.metadata.merge_key,
          ui: livePatch.metadata.ui ?? windowMessage.metadata.ui,
          last_seq: livePatch.metadata.last_seq ?? windowMessage.metadata.last_seq,
          seal_source_event_id:
            livePatch.metadata.seal_source_event_id ?? windowMessage.metadata.seal_source_event_id,
        },
      };
  }
}

function mergeHistorySummaryMessage(
  windowMessage: HistorySummaryMessage,
  livePatch: HistorySummaryMessage,
): HistorySummaryMessage {
  return {
    ...mergeCommonFields(windowMessage, livePatch),
    role: 'system',
    type: 'history_summary',
    metadata: { ...windowMessage.metadata, ...livePatch.metadata },
  };
}

function mergeSummarizationProgressMessage(
  windowMessage: SummarizationProgressMessage,
  livePatch: SummarizationProgressMessage,
): SummarizationProgressMessage {
  return {
    ...mergeCommonFields(windowMessage, livePatch),
    role: 'system',
    type: 'summarization_progress',
    metadata: { ...windowMessage.metadata, ...livePatch.metadata },
  };
}
