import { cloneConversationMessage } from '../../../functions/cloneConversationMessage';
import type { BaseMessage } from '../../../types';
import { appendMessage } from '../helpers/messageAccess';
import type { MessageProjectionState } from '../state';
import { ensureRunProjectionState } from './executionProjectionState';

/**
 * 接着跑一次已有的 run 之前，让实时工作区接手它还没结束的工具消息。
 *
 * 从历史打开的对话，这些消息只在历史窗口里；而续跑收到的 `tool_output` 只带结果，不再带入参。
 * 工作区里没有原消息，投影只能用空入参重建工具卡，被各工具的展示合同拒绝，整条事件流随之中断：
 * 用户提交了答复，Agent 也照常回复，界面却显示发送失败。
 *
 * 只接手未结束的：已结束的工具不会再有事件，它们留在历史窗口里。
 */
export function adoptUnsettledRunTools(
  state: MessageProjectionState,
  runId: string,
  windowMessages: readonly BaseMessage[],
): void {
  const runState = ensureRunProjectionState(state, runId);
  for (const message of windowMessages) {
    if (message.type !== 'tool_calls') continue;
    const { run_id: ownerRunId, status, tool_call_id: toolCallId, turn_id: turnId } = message.metadata;
    if (ownerRunId !== runId || status !== 'loading' || !turnId) continue;
    if (runState.toolState.has(toolCallId)) continue;
    // 窗口行是只读快照，投影会就地更新自己的消息，所以接手的是副本。
    if (!state.messageIndex.has(message.id)) appendMessage(state, cloneConversationMessage(message));
    runState.toolState.set(toolCallId, { toolCallId, turnId, messageId: message.id });
  }
}
