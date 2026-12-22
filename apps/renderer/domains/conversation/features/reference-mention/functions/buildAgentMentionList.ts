import { MAX_MENTIONED_AGENTS } from '@app/schemas';
import { formatAgentProjectSummary } from '@/domains/custom-agents';
import {
  groupUserAgentsByProject,
  type UserAgentEntry,
  type UserAgentProjectSummary,
} from '../../user-agents';
import type {
  ConversationAgentMentionItem,
  ConversationDocumentMentionItem,
  ConversationMentionMenuNode,
  ConversationReferenceSuggestionItem,
} from '../definitions/conversationReferenceSuggestion';

export interface AgentMentionListLabels {
  readonly thisProjectGroup: string;
  readonly allProjectsGroup: string;
  readonly otherProjectsSubmenu: string;
  readonly projectAgentsSubmenu: string;
  readonly documentsGroup: string;
  readonly projectSeparator: string;
}

export interface BuildAgentMentionListInput {
  readonly agents: readonly UserAgentEntry[];
  readonly currentProjectId: string | null;
  readonly projects: readonly UserAgentProjectSummary[];
  readonly query: string;
  readonly activeAgentId: string | null;
  readonly documents: readonly ConversationReferenceSuggestionItem[];
  readonly labels: AgentMentionListLabels;
}

/** 已经 @ 过的 Agent 可在同一条消息里重复 @；达到上限后不再允许新增。 */
export function canAddMentionedAgent(
  alreadyMentionedIds: readonly string[],
  targetAgentId: string,
): boolean {
  const distinct = new Set(alreadyMentionedIds);
  return distinct.has(targetAgentId) || distinct.size < MAX_MENTIONED_AGENTS;
}

function makeAgentItem(agent: UserAgentEntry, rightText: string, keyPrefix = 'agent'): ConversationAgentMentionItem {
  return {
    kind: 'agent',
    key: `${keyPrefix}:${agent.agentId}`,
    agent,
    rightText,
  };
}

function makeDocumentItem(reference: ConversationReferenceSuggestionItem): ConversationDocumentMentionItem {
  return {
    kind: 'document',
    key: `doc:${reference.key}`,
    reference,
  };
}

function appendSeparatorIfNeeded(nodes: ConversationMentionMenuNode[]): void {
  if (nodes.length > 0 && nodes[nodes.length - 1]?.rowKind !== 'separator') {
    nodes.push({ rowKind: 'separator' });
  }
}

function buildProjectSubmenuChildren(
  groups: readonly {
    readonly project: UserAgentProjectSummary;
    readonly agents: readonly UserAgentEntry[];
  }[],
): ConversationMentionMenuNode[] {
  const children: ConversationMentionMenuNode[] = [];
  for (const group of groups) {
    appendSeparatorIfNeeded(children);
    children.push({ rowKind: 'group', label: group.project.name });
    for (const agent of group.agents) {
      children.push({
        rowKind: 'item',
        item: makeAgentItem(agent, '', `agent:${group.project.id}`),
      });
    }
  }
  return children;
}

function formatAgentProjectNames(
  agent: UserAgentEntry,
  projectNamesById: ReadonlyMap<string, string>,
  labels: AgentMentionListLabels,
): string {
  const names = formatAgentProjectSummary(
    agent.projectIds,
    projectId => projectNamesById.get(projectId) ?? null,
    {
      allProjectsLabel: labels.allProjectsGroup,
      separator: labels.projectSeparator,
    },
  );
  return names || agent.description;
}

/**
 * 构建 @ 候选菜单结构：
 * - 无关键词且有当前项目：本项目 → 所有项目 → 其他项目的 Agent（子菜单）→ 文档；
 * - 无关键词且无当前项目：所有项目 → 项目里的 Agent（子菜单）→ 文档；
 * - 有关键词：不分层，按名字前缀 → 名字包含 → 说明包含排序；不属于当前项目的右侧改写项目名；然后文档；
 * - 正在接手当前对话的 Agent 不出现；已经 @ 过的仍然可选；空分组不出现。
 */
export function buildAgentMentionList(input: BuildAgentMentionListInput): ConversationMentionMenuNode[] {
  const eligibleAgents = input.agents.filter(agent => agent.agentId !== input.activeAgentId);
  const query = input.query.trim().normalize('NFKC').toLowerCase();
  const nodes: ConversationMentionMenuNode[] = [];

  if (query.length > 0) {
    const projectNamesById = new Map(input.projects.map(project => [project.id, project.name] as const));
    const prefixMatches: UserAgentEntry[] = [];
    const nameContainsMatches: UserAgentEntry[] = [];
    const descriptionMatches: UserAgentEntry[] = [];

    for (const agent of eligibleAgents) {
      const normalizedName = agent.name.normalize('NFKC').toLowerCase();
      const normalizedDescription = agent.description.normalize('NFKC').toLowerCase();
      if (normalizedName.startsWith(query)) {
        prefixMatches.push(agent);
      } else if (normalizedName.includes(query)) {
        nameContainsMatches.push(agent);
      } else if (normalizedDescription.includes(query)) {
        descriptionMatches.push(agent);
      }
    }

    const rankedAgents = [...prefixMatches, ...nameContainsMatches, ...descriptionMatches];
    for (const agent of rankedAgents) {
      const inCurrentOrAll = agent.projectIds.length === 0
        || (input.currentProjectId !== null && agent.projectIds.includes(input.currentProjectId));
      const rightText = inCurrentOrAll
        ? agent.description
        : formatAgentProjectNames(agent, projectNamesById, input.labels);
      nodes.push({ rowKind: 'item', item: makeAgentItem(agent, rightText) });
    }

    if (input.documents.length > 0) {
      if (nodes.length > 0) {
        nodes.push({ rowKind: 'separator' });
        nodes.push({ rowKind: 'group', label: input.labels.documentsGroup });
      }
      for (const reference of input.documents) {
        nodes.push({ rowKind: 'item', item: makeDocumentItem(reference) });
      }
    }
    return nodes;
  }

  const grouped = groupUserAgentsByProject({
    agents: eligibleAgents,
    currentProjectId: input.currentProjectId,
    projects: input.projects,
  });

  if (input.currentProjectId !== null) {
    const otherProjectsChildren = buildProjectSubmenuChildren(grouped.otherProjects);

    if (grouped.thisProject.length > 0) {
      nodes.push({ rowKind: 'group', label: input.labels.thisProjectGroup });
      for (const agent of grouped.thisProject) {
        nodes.push({ rowKind: 'item', item: makeAgentItem(agent, agent.description) });
      }
    }

    if (grouped.allProjects.length > 0 || otherProjectsChildren.length > 0) {
      appendSeparatorIfNeeded(nodes);
      if (grouped.allProjects.length > 0) {
        nodes.push({ rowKind: 'group', label: input.labels.allProjectsGroup });
        for (const agent of grouped.allProjects) {
          nodes.push({ rowKind: 'item', item: makeAgentItem(agent, agent.description) });
        }
      }
      if (otherProjectsChildren.length > 0) {
        nodes.push({
          rowKind: 'submenu',
          key: 'submenu:other-projects',
          label: input.labels.otherProjectsSubmenu,
          children: otherProjectsChildren,
        });
      }
    }
  } else {
    const projectAgentsChildren = buildProjectSubmenuChildren(grouped.otherProjects);

    if (grouped.allProjects.length > 0) {
      nodes.push({ rowKind: 'group', label: input.labels.allProjectsGroup });
      for (const agent of grouped.allProjects) {
        nodes.push({ rowKind: 'item', item: makeAgentItem(agent, agent.description) });
      }
    }
    if (projectAgentsChildren.length > 0) {
      nodes.push({
        rowKind: 'submenu',
        key: 'submenu:project-agents',
        label: input.labels.projectAgentsSubmenu,
        children: projectAgentsChildren,
      });
    }
  }

  if (input.documents.length > 0) {
    appendSeparatorIfNeeded(nodes);
    nodes.push({ rowKind: 'group', label: input.labels.documentsGroup });
    for (const reference of input.documents) {
      nodes.push({ rowKind: 'item', item: makeDocumentItem(reference) });
    }
  }

  return nodes;
}
