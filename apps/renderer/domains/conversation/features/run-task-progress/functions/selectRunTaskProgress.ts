import { isObjectLike } from '@linnya/foundation';
import type { TaskState } from '@app/schemas';
import type { BaseMessage, ToolCallMessage } from '../../../types';
import type { TaskStatePresentationData } from '../../../ui/tools/taskstate/definitions/taskStatePresentation';

/**
 * 本轮最新一次成功的 task_write。只看 task_write：它是模型主动更新计划的事实；task_read 只是读回。
 * 长运行里最新一次写入不在已加载窗口时找不到，托盘就不显示，不去翻更早的轮次。
 */
export function findLatestRunTaskWrite(
  messages: readonly BaseMessage[],
  runId: string,
): ToolCallMessage | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message?.type === 'tool_calls'
      && message.metadata.run_id === runId
      && message.metadata.tool_name === 'task_write'
      && message.metadata.status === 'success'
    ) {
      return message;
    }
  }
  return null;
}

type TaskWriteSnapshot = Extract<TaskStatePresentationData, { readonly kind: 'snapshot' }>;

function isTaskWriteSnapshot(value: unknown): value is TaskWriteSnapshot {
  return isObjectLike(value)
    && value['kind'] === 'snapshot'
    && value['operation'] === 'write'
    && isObjectLike(value['taskstate']);
}

/**
 * 读 admission 时 TaskState 工具卡已经投影好的计划，不在这里重新 parse 原始结果：
 * 托盘在 Vue computed 里读，渲染期抛错会打断整轮刷新（INV-54）。
 * 投影不是写入快照时（例如结果不符合合同、投影成了错误）返回 null，托盘不显示。
 */
export function readTaskWriteState(message: ToolCallMessage): TaskState | null {
  const presentation = message.toolPresentation;
  if (presentation?.uiKey !== 'task_write') return null;
  return isTaskWriteSnapshot(presentation.data) ? presentation.data.taskstate : null;
}
