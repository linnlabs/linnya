import type { ConversationNextRequest } from '@app/schemas';
import { runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import type { FlowOrchestrator } from 'src/app-hosts/linnya/adapters/flow/flow.orchestrator';
import { conversationBusyError } from 'src/app-hosts/linnya/application/conversation-control';

/**
 * 一段会话的前台位置由运行登记裁决。选会话时还空闲、登记时已被同时到达的另一次调用占住，
 * 是调用方能处理的“会话正忙”，不是内部错误。
 */
export async function startFlowRun(
  flow: Pick<FlowOrchestrator, 'nextDetached'>,
  request: ConversationNextRequest,
): ReturnType<FlowOrchestrator['nextDetached']> {
  try {
    return await flow.nextDetached(request);
  } catch (error) {
    if (request.conversation_id && error instanceof runSupervisor.RunConcurrencyKeyOccupiedError) {
      throw conversationBusyError(request.conversation_id);
    }
    throw error;
  }
}
