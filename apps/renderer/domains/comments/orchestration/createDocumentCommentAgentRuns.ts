import { shallowReactive } from 'vue';
import type { DocumentCommentAgentRun } from '@app/schemas';
import type {
  CommentAgentActionResult,
  CommentAgentRunState,
  CommentAgentStartFailure,
  DocumentCommentAgentRuns,
} from '../definitions/commentAgents';
import type { DocumentCommentsController } from '../definitions/documentCommentsController';
import { isCommentAgentRunUnderway } from '../functions/commentAgentRuns';
import {
  listCommentAgentRuns,
  startCommentAgentRuns,
  stopCommentAgentRuns,
  subscribeCommentAgentRunsChanged,
} from '../infrastructure/commentAgentRunsGateway';

/** 状态都是只有几个文字字段的小对象。内容没变时沿用旧的，界面不会跟着重画。 */
function isSameState(left: CommentAgentRunState | undefined, right: CommentAgentRunState): boolean {
  return left !== undefined && JSON.stringify(left) === JSON.stringify(right);
}

/**
 * 一份打开的文档的处理状态。文档打开时读一次，之后跟着后端的变化重读；关闭后晚到的结果一律不写。
 */
export function createDocumentCommentAgentRuns(
  controller: Pick<DocumentCommentsController, 'documentId' | 'whenSaved'>,
): DocumentCommentAgentRuns & { close(): void } {
  const { documentId } = controller;
  const states = shallowReactive(new Map<string, CommentAgentRunState>());
  let runs: readonly DocumentCommentAgentRun[] = [];
  /** 后端还不知道的：正在交出去的和没能开始的。 */
  const attempts = new Map<string, CommentAgentRunState>();
  let closed = false;
  let reading = false;
  let rereadRequested = false;
  let revision = 0;

  function publish(): void {
    const next = new Map<string, CommentAgentRunState>(runs.map(run => [run.threadId, run]));
    for (const [threadId, attempt] of attempts) {
      // 别处已经让它开始处理了，先前没能开始的那次不用再提。
      if (attempt.status === 'not_started' && isCommentAgentRunUnderway(next.get(threadId))) attempts.delete(threadId);
      else next.set(threadId, attempt);
    }
    for (const threadId of [...states.keys()]) if (!next.has(threadId)) states.delete(threadId);
    for (const [threadId, state] of next) if (!isSameState(states.get(threadId), state)) states.set(threadId, state);
  }

  function replace(next: readonly DocumentCommentAgentRun[]): void {
    revision += 1;
    if (closed) return;
    runs = next;
    publish();
  }

  /** 同一时刻只有一个读取，读的时候又变了就再读一次。读到一半开始或停止有了结果，分不清哪份更新，也再读一次。 */
  async function refresh(): Promise<void> {
    if (reading) {
      rereadRequested = true;
      return;
    }
    reading = true;
    try {
      do {
        rereadRequested = false;
        const readFrom = revision;
        const response = await listCommentAgentRuns({ documentId });
        if (readFrom !== revision) rereadRequested = true;
        else if (response.success) replace(response.runs);
      } while (rereadRequested && !closed);
    } catch (error) {
      // 读不到就保留上一次的，等下一次变化。
      console.warn('[comments] 读取评论处理状态失败', error);
    } finally {
      reading = false;
    }
  }

  /** 后台服务正在重开等情况下请求会直接报错，对用户来说同样是没做成，原因按这次要做的事给。 */
  async function run(
    operation: () => Promise<CommentAgentStartFailure | null>, onError: CommentAgentStartFailure,
  ): Promise<CommentAgentActionResult> {
    let reason: CommentAgentStartFailure | null;
    try {
      reason = await operation();
    } catch (error) {
      console.error('[comments] 评论处理请求失败', error);
      reason = onError;
    }
    return reason === null ? { ok: true } : { ok: false, reason };
  }

  const unsubscribe = subscribeCommentAgentRunsChanged(documentId, () => void refresh());
  void refresh();

  return {
    states,

    async start({ threadIds, agentId, model, message }) {
      // 连点两次，第二次不再交。
      if (threadIds.some(threadId => isCommentAgentRunUnderway(states.get(threadId)))) return { ok: false, reason: 'already_running' };
      for (const threadId of threadIds) attempts.set(threadId, { threadId, agentId, status: 'starting' });
      publish();
      const result = await run(async () => {
        // 评论先落库：后端按编号去读，没存好时它读不到。
        if (!await controller.whenSaved()) return 'not_saved';
        if (!model) return 'model_missing';
        const response = await startCommentAgentRuns({ documentId, threadIds: [...threadIds], agentId, ...model, message });
        if (!response.success) return response.code;
        for (const threadId of threadIds) attempts.delete(threadId);
        replace(response.runs);
        return null;
      }, 'start_failed');
      if (result.ok || closed) return result;
      const [threadId] = threadIds;
      for (const id of threadIds) attempts.delete(id);
      // 几条一起没能开始是同一个原因，由发起的地方说一次，不在每张卡片上重复；已经在处理的那条重读后会显示出来。
      if (threadIds.length === 1 && result.reason !== 'already_running') {
        attempts.set(threadId, { threadId, agentId, status: 'not_started', reason: result.reason });
      }
      publish();
      void refresh();
      return result;
    },

    stop: threadId => run(async () => {
      const response = await stopCommentAgentRuns({ documentId, threadIds: [threadId] });
      if (!response.success) return response.code;
      replace(response.runs);
      return null;
    }, 'comment_failed'),

    close() {
      closed = true;
      unsubscribe();
    },
  };
}
