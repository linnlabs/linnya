import { generateAiMessageId } from '@linnlabs/linnkit/contracts';
import * as contextManager from '@linnlabs/linnkit/context-manager';
import type { AiMessage } from '@linnlabs/linnkit/contracts';
import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';

/**
 * 单轮 Agent 的消息基类。批注要写入对话，但只消费当前请求的文档上下文。
 * 具体字段由批注任务拼装，一次性文字生成不经过该基类。
 */
export abstract class SingleTurnAgentTask extends contextManager.agentTasks.BaseAgentTask {
  readonly supportsFrozenSystemPrompt = true;
  protected abstract buildSystemPrompt(request: AgentInvokeRequest): string;
  protected abstract buildUserMessage(request: AgentInvokeRequest): string;

  protected getSystemPrompt(request: AgentInvokeRequest): string {
    return request.frozenSystemPrompt ?? this.buildSystemPrompt(request);
  }

  buildMessages(request: AgentInvokeRequest, _history: AiMessage[]): AiMessage[] {
    const now = Date.now();
    const systemPrompt = this.getSystemPrompt(request).trim();
    const userMessage = this.buildUserMessage(request);
    const messages: AiMessage[] = [];

    if (systemPrompt) {
      messages.push({
        id: generateAiMessageId(),
        role: 'system',
        type: 'system_prompt',
        content: systemPrompt,
        timestamp: now,
      });
    }

    messages.push({
      id: generateAiMessageId(),
      role: 'user',
      type: 'user_input',
      content: userMessage,
      timestamp: now + 1,
    });

    return messages;
  }
}
