import { describe, expect, it } from 'vitest';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import {
  CONVERSATION_IMAGE_ATTACHMENT_MENU_VALUE,
  CONVERSATION_MANAGE_AGENTS_MENU_VALUE,
  readConversationAgentMenuValue,
} from '../definitions/conversationInputActionMenu';
import { buildConversationInputActionMenuOptions } from './buildConversationInputActionMenuOptions';

const agentId = (raw: string) => ConversationSelectedAgentIdSchema.parse(raw);
const StubIcon = { render: () => null };

describe('buildConversationInputActionMenuOptions', () => {
  it('按附件 → 由谁接手这段对话（用户 Agent → 内置 → 其他项目的 Agent 子菜单）→ 分隔线 → 管理 Agent 排序', () => {
    const options = buildConversationInputActionMenuOptions({
      attachmentGroupLabel: '添加附件',
      agentGroupLabel: '由谁接手这段对话',
      imageLabel: '图片',
      imageIconComponent: StubIcon,
      imageDisabled: false,
      primaryUserAgents: [
        { id: agentId('custom:review'), label: '审稿' },
        { id: agentId('custom:translate'), label: '翻译' },
      ],
      builtinAgents: [
        { id: agentId('research'), label: '研究' },
        { id: agentId('slides'), label: '演示文稿' },
      ],
      otherProjectsSubmenuLabel: '其他项目的 Agent',
      otherProjectsIconComponent: StubIcon,
      otherProjectGroups: [
        {
          projectName: '客户访谈',
          agents: [{ id: agentId('custom:minutes'), label: '会议纪要' }],
        },
        {
          projectName: '品牌白皮书',
          agents: [{ id: agentId('custom:contract'), label: '合同' }],
        },
      ],
      manageAgentsLabel: '管理 Agent',
      manageAgentsIconComponent: StubIcon,
    });

    expect(options.map(item => (item.isSeparator ? '---' : item.isGroup ? `[${item.label}]` : item.text))).toEqual([
      '[添加附件]',
      '图片',
      '---',
      '[由谁接手这段对话]',
      '审稿',
      '翻译',
      '研究',
      '演示文稿',
      '其他项目的 Agent',
      '---',
      '管理 Agent',
    ]);

    expect(options[1]?.value).toBe(CONVERSATION_IMAGE_ATTACHMENT_MENU_VALUE);
    expect(readConversationAgentMenuValue(options[4]?.value ?? '')).toBe('custom:review');
    expect(options[options.length - 1]?.value).toBe(CONVERSATION_MANAGE_AGENTS_MENU_VALUE);

    const submenu = options[8]?.children ?? [];
    expect(submenu.map(item => (item.isSeparator ? '---' : item.isGroup ? `[${item.label}]` : item.text))).toEqual([
      '[客户访谈]',
      '会议纪要',
      '---',
      '[品牌白皮书]',
      '合同',
    ]);
  });

  it('无其他项目 Agent 时隐藏子菜单，但即使 0 个用户 Agent 也始终保留“管理 Agent”', () => {
    const options = buildConversationInputActionMenuOptions({
      attachmentGroupLabel: '添加附件',
      agentGroupLabel: '由谁接手这段对话',
      imageLabel: '图片',
      imageIconComponent: StubIcon,
      imageDisabled: true,
      primaryUserAgents: [],
      builtinAgents: [{ id: agentId('research'), label: '研究' }],
      otherProjectsSubmenuLabel: '其他项目的 Agent',
      otherProjectsIconComponent: StubIcon,
      otherProjectGroups: [],
      manageAgentsLabel: '管理 Agent',
      manageAgentsIconComponent: StubIcon,
    });

    expect(options.map(item => (item.isSeparator ? '---' : item.isGroup ? `[${item.label}]` : item.text))).toEqual([
      '[添加附件]',
      '图片',
      '---',
      '[由谁接手这段对话]',
      '研究',
      '---',
      '管理 Agent',
    ]);
    expect(options[1]?.disabled).toBe(true);
  });
});
