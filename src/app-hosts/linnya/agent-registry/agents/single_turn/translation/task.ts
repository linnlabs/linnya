import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { translation } from '../../../one_shot/translation';
import { hideThinkTagChunk, SingleTurnAgentTask } from '../shared/task';

export class TranslationSingleTurnAgentTask extends SingleTurnAgentTask {
  readonly name = 'TranslationSingleTurnAgentTask';

  protected buildSystemPrompt(): string {
    return translation.systemPrompt();
  }

  protected buildUserMessage(request: AgentInvokeRequest): string {
    const prompt = request.query;
    if (prompt.includes('<text_to_translate>') && prompt.includes('<target_language>')) return prompt;
    return translation.userMessage({
      text: (request.context_before || prompt).trim(),
      targetLanguage: (request.currentBlockContent || 'English').trim(),
    });
  }

  processResponse(rawResponse: string): string {
    return translation.processResponse(rawResponse);
  }

  processStreamChunk(chunk: string): string {
    return hideThinkTagChunk(chunk);
  }
}
