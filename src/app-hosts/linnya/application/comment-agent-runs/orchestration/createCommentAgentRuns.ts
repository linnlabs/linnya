import type {
  DocumentCommentAgentRun,
  DocumentCommentAgentRunsFailureCode,
  DocumentCommentAgentRunsListRequestSchema,
  DocumentCommentAgentRunsResponse,
  DocumentCommentAgentRunsStartRequestSchema,
  DocumentCommentAgentRunsStopRequestSchema,
  DocumentCommentThread,
} from '@app/schemas';
import type { z } from 'zod';
import { DOCUMENT_COMMENTS_FENCE_KIND } from '../../../context/agent/registerLinnyaFences';
import { classifyRunExecution, createCoalescedCheck, readConversationActivity } from '../../conversation-activity';
import type { CommentAgentRunPorts, CommentedDocument } from '../definitions/commentAgentRunPorts';
import type { CommentAgentRunRecord } from '../definitions/commentAgentRunStore';
import { formatCommentConversationTitle, readThreadRequest } from '../functions/commentAgentRunText';
import { formatDocumentCommentsFence } from '../functions/formatDocumentCommentsFence';
import { isUnderway, projectCommentAgentRun } from '../functions/projectCommentAgentRun';
import { createCommentAgentRunSettler, readRunActivities } from './settleCommentAgentRuns';

type StartRequest = z.output<typeof DocumentCommentAgentRunsStartRequestSchema>;

/**
 * 把评论交给 Agent：发起一次普通对话，运行结束后让每条讨论都有回复或说得清为什么没有。
 *
 * 发起、停止和检查排成一队：同一条讨论同时交两次，第二次一定看得到第一次。
 */
export function createCommentAgentRuns(ports: CommentAgentRunPorts) {
  const settle = createCommentAgentRunSettler(ports);
  let queue: Promise<unknown> = Promise.resolve();
  let unsubscribe: (() => void) | null = null;

  function serialize<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = queue.then(operation);
    // 失败交还发起这次操作的一方，后面的照常继续。
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  const checks = createCoalescedCheck({
    check: () => serialize(settle),
    onFailure: error => ports.logError('Comment agent run check failed', error),
  });

  const fail = (code: DocumentCommentAgentRunsFailureCode): DocumentCommentAgentRunsResponse => ({ success: false, code });

  async function read(documentId: string): Promise<DocumentCommentAgentRunsResponse> {
    if (!ports.readDocument(documentId)) return fail('document_not_found');
    const records = ports.store.readDocument(documentId);
    const activities = await readRunActivities(ports, records.filter(record => record.outcome === null));
    // 运行完成了却还没写回，多半是启动时对话的显示数据还在重建，重建好没有通知；趁界面来读时再试一次。
    if (records.some(record => record.outcome === null
      && classifyRunExecution(activities.get(record.runId)) === 'completed')) checks.request();
    return {
      success: true,
      runs: records.flatMap((record): DocumentCommentAgentRun[] => {
        const run = projectCommentAgentRun(record, activities.get(record.runId));
        return run ? [run] : [];
      }),
    };
  }

  /**
   * 同一条讨论交给同一个 Agent 时接着原来的对话；文档移到了别的项目时原对话不再适用。
   * 原对话正在运行别的内容时也不等它：一批里漏掉的两条各有一个重试按钮，不能因为来自同一段对话就有一条点不动。
   */
  async function findConversation(
    previous: CommentAgentRunRecord | undefined, agentId: string, document: CommentedDocument,
  ): Promise<string | null> {
    if (previous?.agentId !== agentId) return null;
    const metadata = await ports.conversations.getConversationMetadata(previous.conversationId);
    if (metadata?.project_id !== document.projectId) return null;
    const activity = await readConversationActivity(ports.activity, previous.conversationId);
    return isUnderway(classifyRunExecution(activity)) ? null : previous.conversationId;
  }

  async function submit(
    request: StartRequest, document: CommentedDocument, threads: readonly DocumentCommentThread[], existingConversationId: string | null,
  ): Promise<void> {
    const replyBy = request.message === null ? 'host' : 'agent';
    const message = request.message ?? readThreadRequest(threads[0]!);
    const conversationId = existingConversationId ?? ports.createConversationId();
    if (existingConversationId === null) {
      // 不设权限档：没有单独选过档位的新对话跟随全局设置，与用户自己新建的一样。
      await ports.conversations.materializeOriginConversation({
        conversationId, projectId: document.projectId, title: formatCommentConversationTitle(document.name, threads, message),
      });
    }
    await ports.conversations.updateConversationSelectedAgent(conversationId, request.agentId, document.projectId);
    const startedAt = ports.now();
    const { runId } = await ports.flow.start({
      conversation_id: conversationId,
      project_id: document.projectId,
      new_events: [{ type: 'user_input', content: message, timestamp: startedAt, source: 'user' }],
      options: {
        model_id: request.modelId,
        ...(request.reasoningEffort === null ? {} : { reasoning_effort: request.reasoningEffort }),
        selected_agent_id: request.agentId,
        project_metadata: { id: document.projectId },
        run_lane: 'foreground',
        event_visibility: 'conversation',
        fences: [{
          kind: DOCUMENT_COMMENTS_FENCE_KIND,
          content: formatDocumentCommentsFence({ document, threads, replyBy, formatAuthor: ports.createAuthorFormatter() }),
        }],
      },
    });
    ports.store.save(threads.map(thread => ({
      documentId: request.documentId, threadId: thread.id, agentId: request.agentId,
      conversationId, runId, replyBy, startedAt, outcome: null,
    })));
  }

  return {
    list: ({ documentId }: z.output<typeof DocumentCommentAgentRunsListRequestSchema>) => read(documentId),

    start: (request: StartRequest): Promise<DocumentCommentAgentRunsResponse> => serialize(async () => {
      const document = ports.readDocument(request.documentId);
      if (!document) return fail('document_not_found');
      if (!ports.listAgents(document.projectId).some(agent => agent.id === request.agentId && agent.assignable)) {
        return fail('agent_unavailable');
      }
      if (!ports.modelAvailable(request.modelId)) return fail('model_unavailable');

      const comments = await ports.comments.list(request.documentId);
      if (!comments.success) return fail(comments.code === 'comments_unavailable' || comments.code === 'document_not_found'
        ? comments.code : 'comment_failed');
      const wanted = new Set(request.threadIds);
      const threads = comments.threads.filter(thread => wanted.has(thread.id));
      if (threads.length !== wanted.size) return fail('comment_not_found');

      const previous = ports.store.readDocument(request.documentId).filter(record => wanted.has(record.threadId));
      const activities = await readRunActivities(ports, previous.filter(record => record.outcome === null));
      const statuses = previous.map(record => projectCommentAgentRun(record, activities.get(record.runId))?.status);
      if (statuses.includes('running') || statuses.includes('needs_user')) return fail('already_running');
      const conversationId = threads.length === 1 ? await findConversation(previous[0], request.agentId, document) : null;
      try {
        await submit(request, document, threads, conversationId);
      } catch (error) {
        ports.logError(`Failed to hand comments of ${request.documentId} to ${request.agentId}`, error);
        return fail('start_failed');
      }
      await settle();
      return read(request.documentId);
    }),

    stop: ({ documentId, threadIds }: z.output<typeof DocumentCommentAgentRunsStopRequestSchema>): Promise<DocumentCommentAgentRunsResponse> =>
      serialize(async () => {
        const open = ports.store.readDocument(documentId)
          .filter(record => record.outcome === null && threadIds.includes(record.threadId));
        const activities = await readRunActivities(ports, open);
        for (const [runId, conversationId] of new Map(open.map(record => [record.runId, record.conversationId]))) {
          if (isUnderway(classifyRunExecution(activities.get(runId)))) await ports.flow.stop(runId, conversationId, 'user_stop');
        }
        await settle();
        return read(documentId);
      }),

    /**
     * 开始听运行、审批、文档和评论的变化，并先补一次：上次退出前后完成的运行在这里写回。
     * 要等启动恢复收口了遗留的运行、插件的文档类型也就绪以后再调用。
     */
    connect(subscribe: (listener: () => void) => () => void): void {
      if (unsubscribe) throw new Error('Comment agent runs are already connected');
      unsubscribe = subscribe(checks.request);
      checks.request();
    },

    /** 不停正在跑的运行：退出后由启动恢复收口，界面显示“应用退出时中断”。 */
    async disconnect(): Promise<void> {
      unsubscribe?.();
      checks.stop();
      await queue;
    },
  };
}

export type CommentAgentRuns = ReturnType<typeof createCommentAgentRuns>;
