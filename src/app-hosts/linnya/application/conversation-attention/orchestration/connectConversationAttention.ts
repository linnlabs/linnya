import type {
  ConversationAttentionHandle,
  ConversationAttentionPorts,
} from '../definitions/conversationAttention';
import {
  buildConversationAttentionNotification,
  collectConversationWaitingSnapshots,
  createEmptyAttentionHandledState,
  resolveConversationAttentionSource,
  selectNewAttentionTriggers,
  withoutVisibleWaits,
  type AttentionHandledState,
} from '../functions/selectAttentionTriggers';

/** 运行状态、审批与决策卡的变化常在几毫秒内连着来；合并成一次检查。 */
const COALESCE_DELAY_MS = 50;

/**
 * 所有对话停下等批准命令、等回答提问或有归用户处理的待答决策卡时通知一次。
 *
 * 启动时先读取一次当前已存在的等待项建立基线（不发通知），防止 App 重启恢复跨重启的
 * `awaiting_user` 运行或已有未答决策卡时把旧等待全部再通知一遍；基线之后的新等待、
 * 新卡或刚改归用户的卡按稳定身份去重并按同一次停下合并成一条。
 */
export function connectConversationAttention(input: {
  readonly subscribe: (listener: () => void) => () => void;
  readonly ports: ConversationAttentionPorts;
}): ConversationAttentionHandle {
  const { ports } = input;
  let handledState: AttentionHandledState = createEmptyAttentionHandledState();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let checking = false;
  let pending = false;
  let stopped = false;

  async function readSnapshots() {
    const [activities, pendingUserDecisions] = await Promise.all([
      ports.listActivities(),
      ports.decisions.listAwaitingUser(),
    ]);
    return collectConversationWaitingSnapshots({
      activities,
      pendingUserDecisions,
      readPendingApprovalIds: ports.readPendingApprovalIds,
      readPendingInteractionId: ports.readPendingInteractionId,
    });
  }

  async function check(options: { readonly notify: boolean }): Promise<void> {
    const snapshots = await readSnapshots();
    const { triggers, nextState } = selectNewAttentionTriggers(snapshots, handledState);
    // 先提交已处理状态再投递：投递失败、开关关闭或用户正在看都不重播同一件事。
    handledState = nextState;
    if (!options.notify) return;

    for (const candidate of triggers) {
      if (stopped) return;
      if (!ports.isEnabled()) continue;
      const trigger = withoutVisibleWaits(candidate, ports.isConversationVisible);
      if (!trigger) continue;
      const meta = await ports.readConversationMeta(trigger.conversationId);
      if (!meta) continue;
      const source = resolveConversationAttentionSource({
        conversationId: trigger.conversationId,
        runId: trigger.primaryRunId,
        readExternalSender: ports.readExternalSender,
        isScheduledRun: ports.isScheduledRun,
        delegations: ports.delegations,
      });
      const notification = buildConversationAttentionNotification({ trigger, meta, source });
      await ports.notify(notification).catch(error => (
        ports.logError('Conversation attention notification unavailable', error)
      ));
    }
  }

  async function drain(initialBaseline: boolean): Promise<void> {
    checking = true;
    try {
      if (initialBaseline) {
        await check({ notify: false }).catch(error => (
          ports.logError('Conversation attention baseline check failed', error)
        ));
      }
      while (pending && !stopped) {
        pending = false;
        await check({ notify: true }).catch(error => (
          ports.logError('Conversation attention check failed', error)
        ));
      }
    } finally {
      checking = false;
    }
  }

  const unsubscribe = input.subscribe(() => {
    if (stopped) return;
    // 基线采样或检查进行中来的信号在结束后立刻补查，不并发读取也不丢信号。
    if (checking) {
      pending = true;
      return;
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      pending = true;
      void drain(false);
    }, COALESCE_DELAY_MS);
    timer.unref?.();
  });

  // 订阅先于基线读取建立，确保基线期间到来的新事件被记录进 pending 而不会落空。
  const ready = drain(true);

  return {
    ready,
    dispose() {
      stopped = true;
      unsubscribe();
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
