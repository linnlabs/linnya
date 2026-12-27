import {
  CONVERSATION_IMAGE_ATTACHMENT_MENU_VALUE,
  CONVERSATION_MANAGE_AGENTS_MENU_VALUE,
  createConversationAgentMenuValue,
  type BuildConversationInputActionMenuOptionsInput,
  type ConversationInputActionMenuAgent,
  type ConversationInputActionMenuOption,
} from '../definitions/conversationInputActionMenu';

function toAgentMenuOption(agent: ConversationInputActionMenuAgent): ConversationInputActionMenuOption {
  return {
    value: createConversationAgentMenuValue(agent.id),
    text: agent.label,
    disabled: agent.disabled,
    iconComponent: agent.iconComponent,
    iconClassName: agent.iconClassName,
  };
}

/**
 * “+”菜单是输入能力的统一入口。分组和条目顺序在纯函数中确定：
 * 添加附件 → 由谁接手这段对话（本项目/所有项目用户 Agent → 内置 Agent → 其他项目的 Agent 子菜单）→ 分隔线 → 管理 Agent。
 */
export function buildConversationInputActionMenuOptions(
  input: BuildConversationInputActionMenuOptionsInput,
): ConversationInputActionMenuOption[] {
  const otherProjectsChildren: ConversationInputActionMenuOption[] = [];
  for (const group of input.otherProjectGroups) {
    if (group.agents.length === 0) continue;
    if (otherProjectsChildren.length > 0) {
      otherProjectsChildren.push({ isSeparator: true });
    }
    otherProjectsChildren.push({ isGroup: true, label: group.projectName });
    for (const agent of group.agents) {
      otherProjectsChildren.push(toAgentMenuOption(agent));
    }
  }

  return [
    { isGroup: true, label: input.attachmentGroupLabel },
    {
      value: CONVERSATION_IMAGE_ATTACHMENT_MENU_VALUE,
      text: input.imageLabel,
      disabled: input.imageDisabled,
      iconComponent: input.imageIconComponent,
    },
    { isSeparator: true },
    { isGroup: true, label: input.agentGroupLabel },
    ...input.primaryUserAgents.map(toAgentMenuOption),
    ...input.builtinAgents.map(toAgentMenuOption),
    ...(otherProjectsChildren.length > 0
      ? [{
          value: 'agents:other-projects',
          text: input.otherProjectsSubmenuLabel,
          iconComponent: input.otherProjectsIconComponent,
          iconClassName: 'input-action-menu-option-folder',
          children: otherProjectsChildren,
        }]
      : []),
    { isSeparator: true },
    {
      value: CONVERSATION_MANAGE_AGENTS_MENU_VALUE,
      text: input.manageAgentsLabel,
      iconComponent: input.manageAgentsIconComponent,
    },
  ];
}
