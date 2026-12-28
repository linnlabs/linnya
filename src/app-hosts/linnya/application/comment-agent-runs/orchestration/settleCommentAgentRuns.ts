import type { ConversationActivity, DocumentCommentAgentRun, DocumentCommentThread } from '@app/schemas';
import { toReadModelAgentId } from '@app/schemas';
import { classifyRunExecution, readConversationActivities } from '../../conversation-activity';
import type { CommentAgentRunPorts } from '../definitions/commentAgentRunPorts';
import type { CommentAgentRunRecord } from '../definitions/commentAgentRunStore';
import { formatReplyBody } from '../functions/commentAgentRunText';
import { isUnderway, projectCommentAgentRun } from '../functions/projectCommentAgentRun';

export type RunActivities = ReadonlyMap<string, ConversationActivity>;

/** 按运行编号精确读：用户随后在同一段对话里继续提问，也不改变这几条讨论的结果。 */
export async function readRunActivities(
  ports: Pick<CommentAgentRunPorts, 'activity'>, records: readonly CommentAgentRunRecord[],
): Promise<RunActivities> {
  const conversationByRun = new Map(records.map(({ runId, conversationId }) => [runId, conversationId]));
  return new Map(await Promise.all([...conversationByRun].map(async ([runId, conversationId]) => {
    const activities = await readConversationActivities(ports.activity, [conversationId], new Map([[conversationId, runId]]));
    return [runId, activities[conversationId]!] as const;
  })));
}

function hasAgentReply(thread: DocumentCommentThread, record: CommentAgentRunRecord): boolean {
  const agentId = toReadModelAgentId(record.agentId);
  return thread.replies.some(({ author, createdAt }) =>
    author.kind === 'agent' && author.agentId === agentId && createdAt >= record.startedAt);
}

/**
 * 看还没了结的几条到哪一步了：讨论没了就停掉运行，运行结束就写回或核对回复，状态变了就通知界面。
 * 调用方保证同一时间只有一次在跑。
 */
export function createCommentAgentRunSettler(ports: CommentAgentRunPorts) {
  /** 上次看到的状态，只用来判断要不要通知和要不要再读一遍文档；重启后从头看一遍。 */
  let seen: ReadonlyMap<string, { readonly documentId: string; readonly status: DocumentCommentAgentRun['status'] }> = new Map();
  const keyOf = ({ documentId, threadId, runId }: CommentAgentRunRecord) => JSON.stringify([documentId, threadId, runId]);

  async function writeReply(record: CommentAgentRunRecord): Promise<void> {
    const answer = await ports.conversations.readRunFinalAnswer(record.conversationId, record.runId);
    // 对话的显示数据还在重建，等下一次变化再写，不写空回复。
    if (answer.status === 'preparing') return;
    const body = formatReplyBody(answer.message?.content ?? null);
    if (body === null) return ports.store.settle(record, 'no_reply');
    const written = await ports.comments.apply(record.documentId, {
      type: 'reply', threadId: record.threadId, commentId: `agent-run-${record.runId}`, body,
    }, ports.agentAuthor(record.agentId, record.conversationId));
    // 编号已经有了：上次写完回复还没来得及记下就退出了。
    if (written.success || written.code === 'comment_exists') ports.store.settle(record, 'replied');
    else if (written.code === 'comment_not_found' || written.code === 'document_not_found') ports.store.remove(record);
  }

  async function settleDocument(
    documentId: string, records: readonly CommentAgentRunRecord[], activities: RunActivities,
  ): Promise<void> {
    const pending = records.filter(record => {
      const activity = activities.get(record.runId);
      const state = classifyRunExecution(activity);
      // 失败和停止的会一直留着等用户重试，看过一次就不用每次再读文档。
      return isUnderway(state) || state === 'completed'
        || seen.get(keyOf(record))?.status !== projectCommentAgentRun(record, activity)?.status;
    });
    if (pending.length === 0) return;
    const comments = await ports.comments.list(documentId);
    // 文档进了回收站，评论跟着看不到，当作讨论已经没有。插件停用等读不出来的情况先不动。
    if (!comments.success && comments.code !== 'document_not_found') return;
    const threads = new Map((comments.success ? comments.threads : []).map(thread => [thread.id, thread]));

    const orphanedRuns = new Map(pending.filter(record => !threads.has(record.threadId)).map(record => [record.runId, record]));
    for (const [runId, record] of orphanedRuns) {
      // 一批里只要还有一条讨论在，运行就要继续。
      const abandoned = records.every(other => other.runId !== runId || !threads.has(other.threadId));
      if (abandoned && isUnderway(classifyRunExecution(activities.get(runId)))) {
        await ports.flow.stop(runId, record.conversationId, 'comment_deleted');
      }
    }
    for (const record of pending) {
      const thread = threads.get(record.threadId);
      if (!thread) {
        ports.store.remove(record);
        continue;
      }
      const state = classifyRunExecution(activities.get(record.runId));
      if (isUnderway(state)) continue;
      if (record.replyBy === 'host') {
        if (state === 'completed') await writeReply(record);
      } else if (hasAgentReply(thread, record)) {
        ports.store.settle(record, 'replied');
      } else if (state === 'completed') {
        ports.store.settle(record, 'no_reply');
      }
    }
  }

  return async function settle(): Promise<void> {
    const open = ports.store.readOpen();
    if (open.length === 0 && seen.size === 0) return;
    const activities = await readRunActivities(ports, open);
    const documentIds = new Set(open.map(record => record.documentId));
    for (const documentId of documentIds) {
      await settleDocument(documentId, open.filter(record => record.documentId === documentId), activities);
    }

    const current = new Map<string, { documentId: string; status: DocumentCommentAgentRun['status'] }>();
    for (const record of ports.store.readOpen()) {
      const run = projectCommentAgentRun(record, activities.get(record.runId));
      if (run) current.set(keyOf(record), { documentId: record.documentId, status: run.status });
    }
    const changed = new Set<string>();
    for (const [key, { documentId, status }] of current) if (seen.get(key)?.status !== status) changed.add(documentId);
    // 不在剩下的里面，就是写回了、讨论删了，或对话被删时级联没了。
    for (const [key, { documentId }] of seen) if (!current.has(key)) changed.add(documentId);
    for (const record of open) if (!current.has(keyOf(record))) changed.add(record.documentId);
    seen = current;
    for (const documentId of changed) ports.publish(documentId);
  };
}
