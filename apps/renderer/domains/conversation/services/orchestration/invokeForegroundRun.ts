import type { ConversationTransportOutcome } from '../../definitions/conversationTransport';
import type { AssistantServiceCallbacks } from '../../types';
import { resolveCurrentConversationMessage } from '../../functions/resolveCurrentConversationMessage';
import {
  reconcileInteractiveRunTransportOutcome,
  useInteractiveRunStore,
} from '../../features/interactive-run';
import { invokeAssistant, type InvokeAssistantParams } from '../assistantService';

export interface InvokeForegroundRunInput {
  readonly conversationId: string;
  /** 这次请求的身份与连接；取消要按运行编号走 `cancelInteractiveRunStartedBy`，不能直接 abort。 */
  readonly controller: AbortController;
  /** 登记之后、发送之前的准备；失败时本次运行按启动失败结束。 */
  readonly prepare?: () => Promise<unknown>;
  readonly params: InvokeAssistantParams;
  readonly callbacks: Omit<AssistantServiceCallbacks, 'onTransportOutcome' | 'onError'>;
}

function createAbortError(): Error {
  const error = new Error('Foreground run was stopped');
  error.name = 'AbortError';
  return error;
}

function assertRunCompleted(outcome: ConversationTransportOutcome, signal: AbortSignal): void {
  if (outcome.kind === 'failed') {
    throw outcome.failure.source === 'client'
      ? outcome.failure.error
      : new Error(outcome.failure.event.error);
  }
  // Host 停下运行时可能先送达 interrupted 收尾，再由取消命令断开连接，两种先后都是“被停止”。
  if (signal.aborted || outcome.kind === 'interrupted' || outcome.event.reason === 'interrupted') {
    throw createAbortError();
  }
  if (outcome.event.reason !== 'complete') {
    throw new Error(outcome.event.reason_message || `Foreground run ended with ${outcome.event.reason}`);
  }
}

/**
 * 由表格填写、插件等入口在对话里发起一次前台运行，并等它结束。
 *
 * 对话运行不随连接关闭而停止，所以登记、取消和断线对账都走 interactive-run，与正文同一条路。
 * 正常完成时返回；被停止时抛 AbortError，其余失败抛出原因。
 */
export async function invokeForegroundRun(input: InvokeForegroundRunInput): Promise<void> {
  const { conversationId, controller } = input;
  const store = useInteractiveRunStore();
  store.beginStart(conversationId, controller);

  let outcome: ConversationTransportOutcome | undefined;
  let failure: Error | undefined;
  try {
    await input.prepare?.();
    await invokeAssistant(input.params, {
      ...input.callbacks,
      onTransportOutcome: async next => {
        outcome = next;
        await reconcileInteractiveRunTransportOutcome(conversationId, controller, next);
      },
      onError: error => { failure ??= error; },
    }, controller.signal);
    if (failure) throw failure;
    if (!outcome) throw new Error('Foreground run finished without a transport outcome');
  } catch (error) {
    // 没走到连接收尾就失败时要结束启动态，否则对话会一直被当作忙碌；对话已删除时不再写回。
    if (!outcome && store.isLatestTransport(conversationId, controller)) {
      store.failRun(conversationId, resolveCurrentConversationMessage('conversation.flow.streamFailed'));
    }
    throw error;
  }
  assertRunCompleted(outcome, controller.signal);
}
