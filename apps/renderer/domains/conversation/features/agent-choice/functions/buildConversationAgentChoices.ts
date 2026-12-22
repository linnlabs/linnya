import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import type { ConversationAgentChoiceContribution } from '@plugin/renderer/pluginContribution';
import {
  resolveConversationAgentChoiceTextPresentation,
  type LocalizedTextResolver,
} from '@/app/plugins/functions/pluginContributionPresentation';
import type { UserAgentEntry } from '../../user-agents';
import type { ConversationAgentChoiceDescriptor } from '../definitions/conversationAgentChoice';

export interface BuildConversationAgentChoicesInput {
  readonly pluginChoices: readonly ConversationAgentChoiceContribution[];
  readonly userAgents: readonly UserAgentEntry[];
  readonly translate?: LocalizedTextResolver;
}

/**
 * 把插件登记的会话 Agent 与用户自定义 Agent 合并成同一种选项描述。
 * 这样“+”菜单、胶囊、applyConversationAgentChoice、侧栏和插件 ensureConversation 共用同一套查找。
 */
export function buildConversationAgentChoices(
  input: BuildConversationAgentChoicesInput,
): ConversationAgentChoiceDescriptor[] {
  const pluginItems: ConversationAgentChoiceDescriptor[] = input.pluginChoices.map((choice) => {
    const text = input.translate
      ? resolveConversationAgentChoiceTextPresentation(choice, input.translate)
      : {
          menuText: choice.menuText ?? choice.id,
          pillText: choice.pillText ?? choice.menuText ?? choice.id,
          ariaLabel: choice.ariaLabel ?? choice.menuText ?? choice.id,
        };
    return {
      id: choice.id,
      agentId: choice.agentId,
      source: 'plugin',
      menuText: text.menuText,
      pillText: text.pillText,
      ariaLabel: text.ariaLabel,
      iconComponent: choice.iconComponent,
      disabled: choice.disabled,
      menuHidden: choice.menuHidden,
    };
  });

  const userItems: ConversationAgentChoiceDescriptor[] = input.userAgents.map((agent) => {
    const selectedAgentId = ConversationSelectedAgentIdSchema.parse(agent.agentId);
    return {
      id: agent.agentId,
      agentId: selectedAgentId,
      source: 'user',
      menuText: agent.name,
      pillText: agent.name,
      ariaLabel: agent.description || agent.name,
      avatar: {
        icon: agent.icon,
        color: agent.color,
      },
      projectIds: agent.projectIds,
      model: agent.model,
    };
  });

  return [...pluginItems, ...userItems];
}
