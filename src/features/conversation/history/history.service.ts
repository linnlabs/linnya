import type {
  ListConversationsQuery,
  ListConversationsResponse,
  ReadEventsQuery,
  ReadEventsResponse,
  ConversationMetadata,
} from './history.schemas';
import type { IEventStore, ConversationListItem, OriginConversationInput } from '../../../app-hosts/linnya/adapters/persistence/event-store';
import type {
  ConversationSubrunTraceResponse,
  SubrunTraceQuery,
  ConversationTurnIndexResponse,
  UiMessagesWindowResponse,
  UiMessagesRefreshResponse,
  UiMessagesUnavailableResponse,
} from './ui-messages.schemas';
import type { createSqliteUiMessagesReader, RunFinalAnswerResult } from '../../../app-hosts/linnya/adapters/persistence/event-store/ui-projection/sqliteUiMessagesReader';
import { Logger } from '../../../shared/logger';
import { decodeConversationListCursor } from '../../../app-hosts/linnya/adapters/persistence/event-store/conversation-list-cursor';
import { RUNTIME_EVENT_TYPES_NEVER_REPLAYED_TO_UI } from '@linnlabs/linnkit/runtime-kernel/events';
import type { ConversationContextUsage, ConversationSelectedAgentId, ConversationUiWindowRefreshRange, ConversationUiWindowCollapseScope } from '@app/schemas';
import type { ConversationDeletionPort } from './definitions/conversationDeletionPort';
import type { ConversationCleanupStatusPort } from './definitions/conversationCleanupStatusPort';
import type { ConversationCleanupRetryOutcome } from '@app/schemas';

const logger = new Logger('HistoryService');

function normalizePositiveIntegerLimit(value: number | undefined, fallback: number, max: number): number {
  if (!Number.isFinite(value) || value === undefined) {
    return fallback;
  }

  return Math.min(Math.max(Math.trunc(value), 1), max);
}

function normalizeCursor(value: number | undefined): number | undefined {
  if (!Number.isFinite(value) || value === undefined) {
    return undefined;
  }

  return Math.trunc(value);
}

function normalizeConversationListCursor(value: string | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  return decodeConversationListCursor(value) ? value : undefined;
}

function normalizeReadDirection(value: ReadEventsQuery['direction']): 'forward' | 'backward' {
  return value === 'forward' ? 'forward' : 'backward';
}

// 只投影两个响应共有的公开字段。mode 仅属于元数据，定时任务折叠信息仅属于列表。
function projectHistoryItem(item: ConversationListItem) {
  return {
    conversation_id: item.conversation_id,
    title: item.title,
    created_at: item.created_at,
    last_event_at: item.last_event_at,
    event_count: item.total_events,
    preview_text: item.preview_text,
    user_message_count: item.user_message_count,
    project_id: item.project_id ?? null,
    is_pinned: item.is_pinned,
    pinned_at: item.pinned_at,
    selected_agent_id: item.selected_agent_id,
    ...(item.origin ? { origin: item.origin } : {}),
  };
}

export class HistoryService {
  constructor(
    private readonly eventStore: Pick<IEventStore,
      'listConversations' | 'readEvents' | 'getConversationMetadata' | 'updateTitle' |
      'updatePinned' | 'updateSelectedAgent' | 'materializeOriginConversation'>,
    private readonly ui: ReturnType<typeof createSqliteUiMessagesReader>,
    private readonly deletion: ConversationDeletionPort,
    private readonly cleanupStatus: ConversationCleanupStatusPort,
    readonly readContextUsage: (conversationId: string, modelId: string) => Promise<ConversationContextUsage | null>,
  ) {}

  async listConversations(query: ListConversationsQuery): Promise<ListConversationsResponse> {
    logger.info('Listing conversations', { query });

    try {
      // 参数验证和归一化
      const normalizedQuery: ListConversationsQuery = {
        limit: normalizePositiveIntegerLimit(query.limit, 30, 100),
        cursor: normalizeConversationListCursor(query.cursor),
        search: query.search?.trim() || undefined,
        // undefined 表示 Linnya 助手的无项目会话列表。
        projectId: query.projectId?.trim() || undefined,
      };

      const result = await this.eventStore.listConversations(normalizedQuery);
      const pendingCleanupIds = await this.cleanupStatus.readPendingConversationIds(
        result.conversations.map(conversation => conversation.conversation_id),
      );
      const projectedResult: ListConversationsResponse = {
        conversations: result.conversations.map(item => ({
          ...projectHistoryItem(item),
          ...(item.scheduled_task ? { scheduled_task: item.scheduled_task } : {}),
          ...(pendingCleanupIds.has(item.conversation_id) ? { cleanup_pending: true } : {}),
        })),
        next_cursor: result.nextCursor,
        has_more: result.hasMore,
      };

      logger.info('Conversations listed successfully', {
        count: projectedResult.conversations.length,
        hasMore: projectedResult.has_more,
      });

      return projectedResult;
    } catch (error) {
      logger.error('Failed to list conversations', error);
      throw error;
    }
  }

  async readConversationEvents(
    conversationId: string,
    query: ReadEventsQuery
  ): Promise<ReadEventsResponse> {
    assertConversationId(conversationId);

    try {
      // 参数验证和归一化
      const normalizedQuery: ReadEventsQuery = {
        limit: normalizePositiveIntegerLimit(query.limit, 50, 200),
        cursor: normalizeCursor(query.cursor),
        direction: normalizeReadDirection(query.direction),
        excludeTypes: RUNTIME_EVENT_TYPES_NEVER_REPLAYED_TO_UI,
      };

      const result = await this.eventStore.readEvents(conversationId, normalizedQuery);

      return {
        events: result.events,
        next_cursor: result.nextCursor,
        has_more: result.hasMore,
        // 此接口的 revision 表示本页条数，不是全量事件数或窗口版本。
        revision: result.events.length,
      };
    } catch (error) {
      logger.error('Failed to read conversation events', { conversationId, error });
      throw error;
    }
  }

  async readUiMessagesRefresh(
    conversationId: string,
    query: ConversationUiWindowRefreshRange,
    scope?: ConversationUiWindowCollapseScope,
  ): Promise<UiMessagesRefreshResponse> {
    assertConversationId(conversationId);
    return this.ui.readWindowRefresh(conversationId, query, scope);
  }

  async readUiMessagesTail(
    conversationId: string,
    limit: number,
    scope?: ConversationUiWindowCollapseScope,
  ): Promise<UiMessagesWindowResponse> {
    assertConversationId(conversationId);
    return this.ui.readTail(conversationId, limit, scope);
  }

  async readUiMessagesBefore(
    conversationId: string,
    cursor: number,
    limit: number,
    scope?: ConversationUiWindowCollapseScope,
  ): Promise<UiMessagesWindowResponse> {
    assertConversationId(conversationId);
    return this.ui.readBefore(conversationId, cursor, limit, scope);
  }

  async readUiMessagesAfter(
    conversationId: string,
    cursor: number,
    limit: number,
    scope?: ConversationUiWindowCollapseScope,
  ): Promise<UiMessagesWindowResponse> {
    assertConversationId(conversationId);
    return this.ui.readAfter(conversationId, cursor, limit, scope);
  }

  async readUiMessagesAround(
    conversationId: string,
    anchorMessageId: string,
    limit: number,
    scope?: ConversationUiWindowCollapseScope,
  ): Promise<UiMessagesWindowResponse> {
    assertConversationId(conversationId);
    return this.ui.readAround(conversationId, anchorMessageId, limit, scope);
  }

  // 只有 HTTP 窗口需要把重建失败投影为 unavailable，CLI 仍直接读取 preparing。
  async resolveUiProjectionAvailability<T extends { readonly status: string; readonly conversation_id: string }>(
    result: T,
  ): Promise<T | UiMessagesUnavailableResponse> {
    if (result.status !== 'preparing') return result;
    return this.ui.hasProjectionRebuildFailure(result.conversation_id)
      ? { status: 'unavailable', conversation_id: result.conversation_id }
      : result;
  }

  async readRunFinalAnswer(
    conversationId: string,
    runId: string,
  ): Promise<RunFinalAnswerResult> {
    assertConversationId(conversationId);
    if (runId.trim().length === 0) {
      throw new Error('runId is required');
    }
    return this.ui.readRunFinalAnswer(conversationId, runId);
  }

  async readTurnIndex(conversationId: string): Promise<ConversationTurnIndexResponse> {
    assertConversationId(conversationId);
    return this.ui.readTurnIndex(conversationId);
  }

  async readSubrunTrace(
    conversationId: string,
    parentToolCallId: string,
    subrunId: string,
    options: Pick<SubrunTraceQuery, 'kinds' | 'limit' | 'cursor'>,
  ): Promise<ConversationSubrunTraceResponse> {
    assertConversationId(conversationId);
    return this.ui.readSubrunTrace(conversationId, parentToolCallId, subrunId, options);
  }

  async getConversationMetadata(conversationId: string): Promise<ConversationMetadata | null> {
    assertConversationId(conversationId);

    logger.info('Getting conversation metadata', { conversationId });

    try {
      const metadata = await this.eventStore.getConversationMetadata(conversationId);

      if (metadata) {
        logger.info('Metadata retrieved successfully', { conversationId });
      } else {
        logger.warn('Conversation not found', { conversationId });
      }

      return metadata && {
        ...projectHistoryItem(metadata),
        current_revision: metadata.total_events,
        mode: metadata.mode,
      };
    } catch (error) {
      logger.error('Failed to get conversation metadata', { conversationId, error });
      throw error;
    }
  }

  async updateConversationTitle(conversationId: string, title: string): Promise<boolean> {
    assertConversationId(conversationId);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      throw new Error('title cannot be empty');
    }

    logger.info('Updating conversation title', { conversationId, title: trimmedTitle });

    try {
      const success = await this.eventStore.updateTitle(conversationId, trimmedTitle);

      if (success) {
        logger.info('Title updated successfully', { conversationId });
      } else {
        logger.warn('Failed to update title - conversation not found', { conversationId });
      }

      return success;
    } catch (error) {
      logger.error('Failed to update conversation title', { conversationId, error });
      throw error;
    }
  }

  async updateConversationPinned(
    conversationId: string,
    pinned: boolean,
  ): Promise<{ success: boolean; isPinned: boolean; pinnedAt?: number }> {
    assertConversationId(conversationId);

    // 取消置顶必须清空旧时间戳，避免影响后续分页排序。
    const pinnedAt = pinned ? Date.now() : null;

    logger.info('Updating conversation pinned state', { conversationId, pinned, pinnedAt });

    try {
      const success = await this.eventStore.updatePinned(conversationId, pinned, pinnedAt);

      if (success) {
        logger.info('Pinned state updated successfully', { conversationId, pinned });
      } else {
        logger.warn('Failed to update pinned state - conversation not found', { conversationId });
      }

      return {
        success,
        isPinned: pinned,
        ...(typeof pinnedAt === 'number' ? { pinnedAt } : {}),
      };
    } catch (error) {
      logger.error('Failed to update conversation pinned state', { conversationId, error });
      throw error;
    }
  }

  async updateConversationSelectedAgent(
    conversationId: string,
    selectedAgentId: ConversationSelectedAgentId | null,
    projectId: string | null,
  ): Promise<boolean> {
    assertConversationId(conversationId);

    return this.eventStore.updateSelectedAgent(conversationId, selectedAgentId, projectId);
  }

  // CLI 首次运行前要先落下身份行、标题与入口标记。
  async materializeOriginConversation(input: OriginConversationInput): Promise<void> {
    if (!input.conversationId.trim()) throw new Error('conversationId is required');
    if (!input.title.trim()) throw new Error('title cannot be empty');
    return this.eventStore.materializeOriginConversation(input);
  }

  async deleteConversation(conversationId: string): Promise<boolean> {
    assertConversationId(conversationId);

    logger.info('Deleting conversation', { conversationId });

    try {
      // App 生命周期要先阻止新运行并清理工作目录，不能从历史接口直删事实。
      const success = await this.deletion.requestDeletion(conversationId);

      if (success) {
        logger.info('Conversation deleted successfully', { conversationId });
      } else {
        logger.warn('Failed to delete conversation - not found', { conversationId });
      }

      return success;
    } catch (error) {
      logger.error('Failed to delete conversation', { conversationId, error });
      throw error;
    }
  }

  async retryPendingCleanup(conversationId: string): Promise<ConversationCleanupRetryOutcome> {
    assertConversationId(conversationId);
    return this.cleanupStatus.retryPending(conversationId);
  }
}

function assertConversationId(conversationId: string): void {
  if (!conversationId || conversationId.trim().length === 0) {
    throw new Error('conversationId is required');
  }
}
