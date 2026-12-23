import type { Component } from 'vue';

export const CONVERSATION_IMAGE_ATTACHMENT_MENU_VALUE = 'attachment:image';
export const CONVERSATION_MANAGE_AGENTS_MENU_VALUE = 'agents:manage';
const CONVERSATION_AGENT_MENU_VALUE_PREFIX = 'agent:';

export interface ConversationInputActionMenuOption {
  readonly value?: string;
  readonly text?: string;
  readonly label?: string;
  readonly disabled?: boolean;
  readonly iconComponent?: Component;
  readonly iconClassName?: string;
  readonly children?: ConversationInputActionMenuOption[];
  readonly isGroup?: boolean;
  readonly isSeparator?: boolean;
}

export interface ConversationInputActionMenuAgent {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly iconComponent?: Component;
  readonly iconClassName?: string;
}

export interface ConversationInputActionMenuProjectGroup {
  readonly projectName: string;
  readonly agents: readonly ConversationInputActionMenuAgent[];
}

export interface BuildConversationInputActionMenuOptionsInput {
  readonly attachmentGroupLabel: string;
  readonly agentGroupLabel: string;
  readonly imageLabel: string;
  readonly imageIconComponent: Component;
  readonly imageDisabled: boolean;
  /** 本项目和所有项目的用户 Agent，排在内置 Agent 之前。 */
  readonly primaryUserAgents: readonly ConversationInputActionMenuAgent[];
  /** 内置 Agent（研究、演示文稿等）。 */
  readonly builtinAgents: readonly ConversationInputActionMenuAgent[];
  /** 其他项目（或无项目时项目里）的 Agent 子菜单；空时不显示。 */
  readonly otherProjectsSubmenuLabel: string;
  readonly otherProjectsIconComponent: Component;
  readonly otherProjectGroups: readonly ConversationInputActionMenuProjectGroup[];
  /** 底部“管理 Agent”入口，即使没有用户 Agent 也始终显示。 */
  readonly manageAgentsLabel: string;
  readonly manageAgentsIconComponent: Component;
}

export function createConversationAgentMenuValue(agentId: string): string {
  return `${CONVERSATION_AGENT_MENU_VALUE_PREFIX}${agentId}`;
}

export function readConversationAgentMenuValue(value: string): string | null {
  if (!value.startsWith(CONVERSATION_AGENT_MENU_VALUE_PREFIX)) return null;
  return value.slice(CONVERSATION_AGENT_MENU_VALUE_PREFIX.length);
}
