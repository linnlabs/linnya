import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import { resolveConversationModelStatus } from '@/domains/model-configuration';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';
import { parseCustomAgentRuntimeId } from '../../user-agents';
import type { ConversationAgentChoiceDescriptor } from '../definitions/conversationAgentChoice';

export type FixedAgentModelState =
  | { readonly locked: false }
  | {
      readonly locked: true;
      readonly modelConfigId: string;
      readonly available: boolean;
      readonly displayText: string;
      readonly tooltip: string;
      readonly agentName: string;
      readonly rawAgentId: string | null;
    };

/**
 * 推导接手的用户 Agent 是否锁定了对话模型及其可用状态。
 * 锁定只体现在选择器显示与禁用上，不覆盖用户原来选定的主模型绑定。
 */
export function resolveFixedAgentModelState(input: {
  readonly activeChoice: ConversationAgentChoiceDescriptor | null;
  readonly pickerSnapshot: ModelPickerSnapshot | null;
  readonly conversationMessage: ConversationMessageResolver;
}): FixedAgentModelState {
  const { activeChoice, pickerSnapshot, conversationMessage } = input;
  if (!activeChoice || activeChoice.source !== 'user' || activeChoice.model?.kind !== 'fixed') {
    return { locked: false };
  }

  const modelConfigId = activeChoice.model.modelConfigId;
  const agentName = activeChoice.pillText;
  const tooltip = conversationMessage('conversation.input.agentChoice.fixedModelTooltip', { name: agentName });
  const rawAgentId = parseCustomAgentRuntimeId(activeChoice.agentId);

  if (pickerSnapshot !== null) {
    const resolved = resolveConversationModelStatus(pickerSnapshot, modelConfigId);
    return {
      locked: true,
      modelConfigId,
      available: resolved.available,
      displayText: resolved.available && resolved.displayName
        ? resolved.displayName
        : conversationMessage('conversation.input.agentChoice.fixedModelUnavailableShort'),
      tooltip,
      agentName,
      rawAgentId,
    };
  }

  return {
    locked: true,
    modelConfigId,
    available: true,
    displayText: conversationMessage('conversation.input.model.loading'),
    tooltip,
    agentName,
    rawAgentId,
  };
}
