import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { audioSummary } from '../../../one_shot/audio_summary';
import { hideThinkTagChunk, SingleTurnAgentTask } from '../shared/task';

export class AudioSummarySingleTurnAgentTask extends SingleTurnAgentTask {
  readonly name = 'AudioSummarySingleTurnAgentTask';

  protected buildSystemPrompt(): string {
    return audioSummary.systemPrompt();
  }

  protected buildUserMessage(request: AgentInvokeRequest): string {
    if (request.query.includes('<audio_transcript>')) return request.query;
    return audioSummary.userMessage({ transcript: (request.context_before || request.query).trim() });
  }

  processResponse(rawResponse: string): string {
    return audioSummary.processResponse(rawResponse);
  }

  processStreamChunk(chunk: string): string {
    return hideThinkTagChunk(chunk);
  }
}
