import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import { listConversationModelNames } from '@/domains/model-configuration';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';
import { parseCustomAgentRuntimeId } from '../../user-agents';
import type { ConversationAgentChoiceDescriptor } from '../definitions/conversationAgentChoice';

export interface FixedAgentCatalogModel {
  readonly id: string;
  readonly name?: string;
  readonly display_name?: string;
  readonly enabled?: boolean;
}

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

function resolveFixedModelFromPicker(
  modelConfigId: string,
  snapshot: ModelPickerSnapshot,
): { readonly available: boolean; readonly displayName: string | null } {
  const names = listConversationModelNames(snapshot);
  for (const provider of snapshot.providers) {
    const matched = provider.models.find(
      model => model.materialized
        && model.model_config_id === modelConfigId
        && model.capabilities.includes('chat'),
    );
    if (matched) {
      return {
        available: provider.credential_available && matched.runtime_available,
        displayName: names.get(modelConfigId) ?? matched.display_name,
      };
    }
  }
  const custom = snapshot.custom_models.find(
    model => model.model_config_id === modelConfigId && model.capabilities.includes('chat'),
  );
  if (custom) {
    return {
      available: custom.runtime_available,
      displayName: names.get(modelConfigId) ?? custom.display_name,
    };
  }
  return { available: false, displayName: null };
}

/**
 * 推导接手的用户 Agent 是否锁定了对话模型及其可用状态。
 * 锁定只体现在选择器显示与禁用上，不覆盖用户原来选定的主模型绑定。
 */
export function resolveFixedAgentModelState(input: {
  readonly activeChoice: ConversationAgentChoiceDescriptor | null;
  readonly pickerSnapshot: ModelPickerSnapshot | null;
  readonly catalogModels: readonly FixedAgentCatalogModel[];
  readonly conversationMessage: ConversationMessageResolver;
}): FixedAgentModelState {
  const { activeChoice, pickerSnapshot, catalogModels, conversationMessage } = input;
  if (!activeChoice || activeChoice.source !== 'user' || activeChoice.model?.kind !== 'fixed') {
    return { locked: false };
  }

  const modelConfigId = activeChoice.model.modelConfigId;
  const agentName = activeChoice.pillText;
  const tooltip = conversationMessage('conversation.input.agentChoice.fixedModelTooltip', { name: agentName });
  const rawAgentId = parseCustomAgentRuntimeId(activeChoice.agentId);

  if (pickerSnapshot !== null) {
    const resolved = resolveFixedModelFromPicker(modelConfigId, pickerSnapshot);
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

  const catalogMatch = catalogModels.find(model => model.id === modelConfigId);
  const available = catalogMatch ? catalogMatch.enabled !== false : catalogModels.length === 0;
  return {
    locked: true,
    modelConfigId,
    available,
    displayText: available && catalogMatch
      ? (catalogMatch.display_name || catalogMatch.name || catalogMatch.id)
      : available
        ? modelConfigId
        : conversationMessage('conversation.input.agentChoice.fixedModelUnavailableShort'),
    tooltip,
    agentName,
    rawAgentId,
  };
}
