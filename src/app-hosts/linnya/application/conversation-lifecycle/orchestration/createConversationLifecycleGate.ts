import type {
  ConversationWorkDirectoryConversationId,
} from '../../../../../domains/conversation-files';
import type {
  ConversationCleanupExecution,
  ConversationLifecycleGate,
  ConversationLifecycleGateScope,
} from '../definitions/conversationLifecycleGate';

/**
 * 内存 gate 只负责当前 App owner 内的竞态排序；跨重启删除屏障仍由 SQLite cleanup job 持有。
 * 同一对话的公开 use case 必须是叶子入口，不能在回调内再次获取同一 gate，否则会自我等待。
 */
export function createConversationLifecycleGate(): ConversationLifecycleGate {
  const tails = new Map<ConversationWorkDirectoryConversationId, Promise<void>>();
  const cleanups = new Map<ConversationWorkDirectoryConversationId, ConversationCleanupExecution>();

  const joinCleanup: ConversationLifecycleGate['joinCleanup'] = (job, run) => {
    const previous = cleanups.get(job.conversationId);
    if (previous?.job.jobId === job.jobId && previous.job.operation === job.operation) return previous;

    // 升级后的删除必须等旧清理的所有副作用结束，即使旧清理失败也要继续执行持久意图。
    const result = previous ? previous.completion.then(run, run) : run();
    const execution: ConversationCleanupExecution = {
      job,
      completion: result.finally(() => {
        if (cleanups.get(job.conversationId) === execution) cleanups.delete(job.conversationId);
      }),
    };
    cleanups.set(job.conversationId, execution);
    return execution;
  };

  return Object.freeze({
    joinCleanup,
    async runExclusive<T>(input: {
      readonly scope: ConversationLifecycleGateScope;
      readonly run: () => Promise<T> | T;
    }): Promise<T> {
      const conversationId = input.scope.conversationId;
      const previous = tails.get(conversationId) ?? Promise.resolve();
      let releaseCurrent: () => void = () => {};
      const current = new Promise<void>((resolve) => {
        releaseCurrent = resolve;
      });
      const tail = previous.then(() => current);
      tails.set(conversationId, tail);

      await previous;
      try {
        return await input.run();
      } finally {
        releaseCurrent();
        if (tails.get(conversationId) === tail) {
          tails.delete(conversationId);
        }
      }
    },
  });
}
