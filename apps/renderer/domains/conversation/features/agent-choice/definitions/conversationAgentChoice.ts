import type { Component } from 'vue';
import type { ConversationSelectedAgentId } from '@app/schemas';
import type { CustomAgentColor, CustomAgentIcon, CustomAgentModel } from '@app/schemas/custom-agents';

/** Renderer 菜单项身份；插件贡献用插件 id，用户 Agent 直接复用运行时身份 `custom:<编号>`。 */
export type ConversationAgentChoiceId = string;

export interface ConversationAgentChoiceAvatar {
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
}

/** 插件与用户自定义 Agent 合并后的统一会话级 Agent 选项描述。 */
export interface ConversationAgentChoiceDescriptor {
  readonly id: ConversationAgentChoiceId;
  readonly agentId: ConversationSelectedAgentId;
  readonly source: 'plugin' | 'user';
  readonly menuText: string;
  readonly pillText: string;
  readonly ariaLabel: string;
  readonly iconComponent?: Component;
  readonly avatar?: ConversationAgentChoiceAvatar;
  readonly projectIds?: readonly string[];
  readonly model?: CustomAgentModel;
  readonly disabled?: boolean;
  readonly menuHidden?: boolean;
}

export interface ConversationAgentChoiceRef {
  readonly id: ConversationAgentChoiceId;
  readonly agentId: ConversationSelectedAgentId;
  readonly disabled?: boolean;
}

export function resolveConversationAgentChoice<T extends ConversationAgentChoiceRef>(
  selectedAgentId: ConversationSelectedAgentId | null,
  choices: readonly T[],
): T | null {
  if (selectedAgentId === null) return null;
  return choices.find((choice) => choice.agentId === selectedAgentId) ?? null;
}

export function resolveConversationAgentChoiceById<T extends ConversationAgentChoiceRef>(
  agentChoiceId: ConversationAgentChoiceId,
  choices: readonly T[],
): T | null {
  return choices.find((choice) => choice.id === agentChoiceId) ?? null;
}

export function requireConversationAgentChoiceById<T extends ConversationAgentChoiceRef>(
  agentChoiceId: ConversationAgentChoiceId,
  choices: readonly T[],
): T {
  const choice = resolveConversationAgentChoiceById(agentChoiceId, choices);
  if (!choice) {
    throw new Error(`[conversation-agent-choice] unknown choice id: ${agentChoiceId}`);
  }
  return choice;
}
