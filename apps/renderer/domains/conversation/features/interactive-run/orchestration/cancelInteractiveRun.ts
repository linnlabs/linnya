import { until } from '@vueuse/core';
import { useInteractiveRunStore } from '../store/interactiveRunStore';
import { reconcileInteractiveRunCommandFailure } from './reconcileInteractiveRunCommandFailure';
import { reconcileTerminalConversationView } from '../../../services/orchestration/reconcileTerminalConversationView';
import { requestForegroundRunCancellation } from './interactiveRunApi';

export interface CancelInteractiveRunDeps {
  readonly reconcileSettledView?: (conversationId: string) => Promise<void>;
  /** 取消来源必须由调用方明确传入，不能把 rerun 或 transport 清理伪装成用户点击。 */
  readonly reason?: 'user_cancelled' | 'rerun_replaced_foreground_run';
}

/** 正在进行的取消，按运行编号去重；收口或失败后移除，失败可以重试。 */
const cancellationsInProgress = new Map<string, Promise<boolean>>();

export async function cancelInteractiveRun(
  conversationId: string,
  deps: CancelInteractiveRunDeps = {},
): Promise<boolean> {
  const store = useInteractiveRunStore();
  const current = store.snapshotFor(conversationId);
  if (current?.status === 'starting' && !current.runId) {
    // 历史消息在新请求接纳前就能编辑。保持 reader 打开，等本次请求拿到身份或退出启动态。
    const generation = store.transportGenerationFor(conversationId);
    await until(() => store.snapshotFor(conversationId)).toMatch(
      snapshot => snapshot?.status !== 'starting' || Boolean(snapshot.runId)
    );
    // 接纳失败可能恢复原暂停任务，不能把替换意图转给它或下一次发送。
    // 同一请求已被另一处取消（例如用户先点停止、随即换新一次）时，一起等它收口，不能当成没有可取消的运行。
    const admitted = store.snapshotFor(conversationId);
    if (store.transportGenerationFor(conversationId) !== generation ||
      (admitted?.status !== 'starting' && admitted?.status !== 'running'
        && admitted?.status !== 'cancelling')) return false;
  }
  const runId = store.snapshotFor(conversationId)?.runId;
  if (!runId) return false;
  // 输入区停止与发起方自己的停止可能同时发生：后来者等同一次收口，不再发第二条取消命令。
  const inProgress = cancellationsInProgress.get(runId);
  if (inProgress) return inProgress;
  const cancellation = settleRunCancellation(conversationId, runId, deps)
    .finally(() => cancellationsInProgress.delete(runId));
  cancellationsInProgress.set(runId, cancellation);
  return cancellation;
}

async function settleRunCancellation(
  conversationId: string,
  runId: string,
  deps: CancelInteractiveRunDeps,
): Promise<boolean> {
  const store = useInteractiveRunStore();
  const reconcileSettledView = deps.reconcileSettledView ?? reconcileTerminalConversationView;
  const generation = store.transportGenerationFor(conversationId);
  // 终态事件可能比命令响应先到，对话随即开始了下一次运行；迟到的响应不论成败，都不能再改动那一次。
  const isSuperseded = (): boolean => store.transportGenerationFor(conversationId) !== generation;
  store.beginCancelling(conversationId);
  const settlement = await (async () => {
    try {
      return await requestForegroundRunCancellation(runId, {
        conversation_id: conversationId,
        reason: deps.reason ?? 'user_cancelled',
      });
    } catch (error) {
      if (isSuperseded()) return null;
      await reconcileInteractiveRunCommandFailure(conversationId, error, 'cancel');
      throw error;
    }
  })();
  if (!settlement || isSuperseded()) return true;

  // Host 返回的是竞争后的持久终态，不是“按钮点击意图”。先按事实终止旧 reader，再读取
  // durable tail；否则自然完成恰好赢过 cancel 时，Renderer 会虚构一个 cancelled 状态。
  store.completeTerminalSettlement(conversationId, settlement.terminal_status);
  try {
    await reconcileSettledView(conversationId);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const reconciliationError = new Error(
      `Run ${runId} settled as ${settlement.terminal_status}, but durable conversation reconciliation failed: ${reason}`,
    );
    // 窗口读取失败由 message-window 持有当前提示；不再把它复制为永久对话消息。
    store.recordCommandError(conversationId, reconciliationError.message);
    throw reconciliationError;
  }
  return true;
}
