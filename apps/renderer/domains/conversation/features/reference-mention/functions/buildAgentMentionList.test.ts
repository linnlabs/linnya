import { describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';
import type { UserAgentEntry, UserAgentProjectSummary } from '../../user-agents';
import type { ConversationReferenceSuggestionItem } from '../definitions/conversationReferenceSuggestion';
import {
  buildAgentMentionList,
  canAddMentionedAgent,
  type AgentMentionListLabels,
} from './buildAgentMentionList';

const LABELS: AgentMentionListLabels = {
  thisProjectGroup: '本项目',
  allProjectsGroup: '所有项目',
  otherProjectsSubmenu: '其他项目的 Agent',
  projectAgentsSubmenu: '项目里的 Agent',
  documentsGroup: '文档',
  projectSeparator: '、',
};

const PROJECTS: readonly UserAgentProjectSummary[] = [
  { id: 'p1', name: '新品发布' },
  { id: 'p2', name: '品牌白皮书' },
  { id: 'p3', name: '客户访谈' },
];

function makeAgent(
  id: string,
  name: string,
  description: string,
  projectIds: readonly string[],
): UserAgentEntry {
  return {
    agentId: `custom:${id}`,
    name,
    description,
    icon: { kind: 'text', text: name[0] ?? 'A' },
    color: { background: 'rose', tone: 'soft', glyph: null },
    projectIds,
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
  };
}

function makeDoc(id: string, label: string): ConversationReferenceSuggestionItem {
  return {
    key: id,
    provider: {
      pluginId: 'test',
      id: 'documents',
      query: async () => [],
      resolveReference: () => ({ kind: 'document', text: label, preview: label }),
    },
    candidate: { id, label, icon: defineComponent({ render: () => null }) },
  };
}

const AGENTS: readonly UserAgentEntry[] = [
  makeAgent('review', '审稿', '给文章挑毛病', ['p1']),
  makeAgent('check', '查证', '核对事实、数字和出处', ['p1']),
  makeAgent('translate', '翻译', '中英互译', []),
  makeAgent('contract', '合同审查', '审核商务条款', ['p2']),
  makeAgent('shared-other', '竞品跟踪', '跨项目审视竞品动态', ['p2', 'p3']),
];

const DOCS: readonly ConversationReferenceSuggestionItem[] = [
  makeDoc('d1', '发布稿 第二版.md'),
];

describe('buildAgentMentionList', () => {
  it('有当前项目且无关键词：按 本项目 → 所有项目 → 其他项目的 Agent 子菜单 → 文档 分组，多项目 Agent 在各项目下都列，且排除当前接手 Agent', () => {
    const nodes = buildAgentMentionList({
      agents: AGENTS,
      currentProjectId: 'p1',
      projects: PROJECTS,
      query: '',
      activeAgentId: 'custom:check',
      documents: DOCS,
      labels: LABELS,
    });

    expect(nodes.map(node => (
      node.rowKind === 'group' ? `G:${node.label}`
        : node.rowKind === 'separator' ? 'SEP'
          : node.rowKind === 'submenu' ? `SUB:${node.label}`
            : `ITEM:${node.item.kind}:${node.item.kind === 'agent' ? node.item.agent.name : node.item.reference.candidate.label}`
    ))).toEqual([
      'G:本项目',
      'ITEM:agent:审稿',
      'SEP',
      'G:所有项目',
      'ITEM:agent:翻译',
      'SUB:其他项目的 Agent',
      'SEP',
      'G:文档',
      'ITEM:document:发布稿 第二版.md',
    ]);

    const submenu = nodes.find(node => node.rowKind === 'submenu');
    expect(submenu?.rowKind).toBe('submenu');
    if (submenu?.rowKind !== 'submenu') return;
    expect(submenu.children.map(child => (
      child.rowKind === 'group' ? `G:${child.label}`
        : child.rowKind === 'separator' ? 'SEP'
          : child.rowKind === 'item' && child.item.kind === 'agent' ? `A:${child.item.agent.name}` : '?'
    ))).toEqual([
      'G:品牌白皮书',
      'A:合同审查',
      'A:竞品跟踪',
      'SEP',
      'G:客户访谈',
      'A:竞品跟踪',
    ]);
  });

  it('无当前项目且无关键词：先列所有项目，再列“项目里的 Agent”子菜单，最后文档', () => {
    const nodes = buildAgentMentionList({
      agents: AGENTS,
      currentProjectId: null,
      projects: PROJECTS,
      query: '',
      activeAgentId: null,
      documents: DOCS,
      labels: LABELS,
    });

    expect(nodes.map(node => (
      node.rowKind === 'group' ? `G:${node.label}`
        : node.rowKind === 'separator' ? 'SEP'
          : node.rowKind === 'submenu' ? `SUB:${node.label}`
            : `ITEM:${node.item.kind}:${node.item.kind === 'agent' ? node.item.agent.name : node.item.reference.candidate.label}`
    ))).toEqual([
      'G:所有项目',
      'ITEM:agent:翻译',
      'SUB:项目里的 Agent',
      'SEP',
      'G:文档',
      'ITEM:document:发布稿 第二版.md',
    ]);
  });

  it('有关键词：不分层，按名字前缀 → 名字包含 → 说明包含排序，不属于当前项目的右侧改写项目名', () => {
    const nodes = buildAgentMentionList({
      agents: AGENTS,
      currentProjectId: 'p1',
      projects: PROJECTS,
      query: '审',
      activeAgentId: null,
      documents: DOCS,
      labels: LABELS,
    });

    const agentItems = nodes
      .filter((node): node is Extract<typeof node, { rowKind: 'item' }> => node.rowKind === 'item' && node.item.kind === 'agent')
      .map(node => node.item.kind === 'agent' ? [node.item.agent.name, node.item.rightText] : []);

    expect(agentItems).toEqual([
      ['审稿', '给文章挑毛病'],
      ['合同审查', '品牌白皮书'],
      ['竞品跟踪', '品牌白皮书、客户访谈'],
    ]);
  });

  it('已满 3 个不同 Agent 时阻止新增第 4 个，已 @ 过的仍可重复选', () => {
    const existing = ['custom:1', 'custom:2', 'custom:3'];
    expect(canAddMentionedAgent(existing, 'custom:2')).toBe(true);
    expect(canAddMentionedAgent(existing, 'custom:4')).toBe(false);
    expect(canAddMentionedAgent(['custom:1', 'custom:2'], 'custom:3')).toBe(true);
  });
});
