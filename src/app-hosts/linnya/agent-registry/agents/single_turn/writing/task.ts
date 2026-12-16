import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { writing } from '../../../one_shot/writing';
import { SingleTurnAgentTask } from '../shared/task';

export class WritingSingleTurnAgentTask extends SingleTurnAgentTask {
  readonly name = 'WritingSingleTurnAgentTask';

  protected buildSystemPrompt(): string {
    return writing.systemPrompt();
  }

  protected buildUserMessage(request: AgentInvokeRequest): string {
    return writing.userMessage({
      instruction: request.query,
      contextBefore: request.context_before ?? '',
      contextAfter: request.context_after ?? '',
    });
  }
}
