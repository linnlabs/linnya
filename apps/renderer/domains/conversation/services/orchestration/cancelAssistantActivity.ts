import { useConversationState } from '../../store/conversationState';
import { useExecutionState } from '../../store/executionState';
import { cancelInteractiveRun } from '../../features/interactive-run';
import { useAnnotationRunOrchestrator } from './annotationRunOrchestrator';
import { cancelContributedAssistantRuns } from '../../ports/contributedAssistantRunCancellationPort';

/** 取消前台、独立批注和已贡献任务；仍保持原同步返回与后台取消错误记录。 */
export function cancelAssistantActivity(): void {
  const conversationState = useConversationState();
  const executionState = useExecutionState();
  const conversationId = conversationState.activeConversationId;
  if (conversationId) {
    void cancelInteractiveRun(conversationId).catch((error: unknown) => {
      console.error('[AssistantStore] foreground run cancellation workflow failed', error);
    });
    // 批注的后台运行就是这个对话的前台运行，由上面的流程取消；这里只收回它写回编辑器的资格。
    useAnnotationRunOrchestrator().stopAnnotationWriteback(conversationId);
  }
  executionState.cancelCurrentStream();
  cancelContributedAssistantRuns();
}
