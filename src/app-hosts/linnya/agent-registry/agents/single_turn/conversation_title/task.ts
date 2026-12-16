import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { conversationTitle } from '../../../one_shot/conversation_title';
import { hideThinkTagChunk, SingleTurnAgentTask } from '../shared/task';

export class ConversationTitleSingleTurnAgentTask extends SingleTurnAgentTask {
  readonly name = 'ConversationTitleSingleTurnAgentTask';

  protected buildSystemPrompt(): string {
    return conversationTitle.systemPrompt();
  }

  protected buildUserMessage(request: AgentInvokeRequest): string {
    const prompt = request.query.trim();
    if (prompt.includes('<conversation>')) {
      return prompt;
    }

    return `<conversation>\n${prompt}\n</conversation>`;
  }

  processResponse(rawResponse: string): string {
    return conversationTitle.processResponse(rawResponse);
  }

  processStreamChunk(chunk: string): string {
    return hideThinkTagChunk(chunk);
  }
}
