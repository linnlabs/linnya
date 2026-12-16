import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { autocomplete } from '../../../one_shot/autocomplete';
import { hideThinkTagChunk, SingleTurnAgentTask } from '../shared/task';

export class AutocompleteSingleTurnAgentTask extends SingleTurnAgentTask {
  readonly name = 'AutocompleteSingleTurnAgentTask';

  protected buildSystemPrompt(): string {
    return autocomplete.systemPrompt();
  }

  protected buildUserMessage(request: AgentInvokeRequest): string {
    const { intentKey, intentConfidence, intentConstraints } = request;
    return autocomplete.userMessage({
      contextBefore: request.context_before ?? '',
      contextAfter: request.context_after ?? '',
      completionLengthHint: request.completionLengthHint || 'Output 2-3 sentences.',
      recentRejections: request.recentRejections,
      behaviorSummary: request.behaviorSummary,
      intent: intentKey && typeof intentConfidence === 'number' && Number.isFinite(intentConfidence)
        ? { key: intentKey, confidence: intentConfidence, constraints: intentConstraints }
        : undefined,
    });
  }

  processResponse(rawResponse: string): string {
    return autocomplete.processResponse(rawResponse);
  }

  processStreamChunk(chunk: string): string {
    return hideThinkTagChunk(chunk);
  }
}
