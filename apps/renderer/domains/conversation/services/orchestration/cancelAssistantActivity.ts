import { useConversationState } from '../../store/conversationState';
import { useExecutionState } from '../../store/executionState';
import { cancelInteractiveRun } from '../../features/interactive-run';

/**
 * 停止当前对话的前台运行。正文、表格填写和插件任务都登记在 interactive-run，
 * 因此只有这一条取消；别的对话里的运行不受影响。同步返回，后台取消失败记录日志。
 */
export function cancelAssistantActivity(): void {
  const conversationState = useConversationState();
  const executionState = useExecutionState();
  const conversationId = conversationState.activeConversationId;
  if (conversationId) {
    void cancelInteractiveRun(conversationId).catch((error: unknown) => {
      console.error('[AssistantStore] foreground run cancellation workflow failed', error);
    });
  }
  executionState.clearError();
}
