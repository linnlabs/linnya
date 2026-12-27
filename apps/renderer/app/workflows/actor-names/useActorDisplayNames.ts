import { computed, type ComputedRef } from 'vue';
import type { DocumentVersionAuthor } from '@app/schemas';
import type { CommentAuthorNameResolver } from '@/domains/comments';
import { useLocalization } from '@app/localization';
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { resolveConversationAgentChoiceTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import { listRetiredConversationAgentNames } from '@/domains/conversation/features/agent-choice';
import { findUserAgentDirectoryPort } from '@/domains/conversation/features/user-agents';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import { resolveKnownReviewAgentName, useReviewStore } from '@/domains/editor/features/Review';
import { useEditorLocalization } from '@/domains/editor/ui/useEditorLocalization';
import {
  formatProjectOverviewActor,
  resolveProjectOverviewAgentName,
} from '@/domains/workspace/features/project-overview/functions/projectOverviewPresentation';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';

/** 改动来源里 Agent 与插件的显示名；插件启停、Agent 注册表变化时整体重算。 */
export interface ActorDisplayNames {
  readonly agentName: (agentId: string | null) => string;
  readonly pluginName: (pluginId: string) => string | null;
}

/**
 * Agent 名取自 Agent 注册表（含已退役 Agent 的可读名称），插件名取自插件注册表。
 * 项目概览的“来源”列与文档历史的“谁改的”共用这一份，两处说法一致；
 * 它要同时读插件注册表、对话域和工作区域的文案，所以放在 app 层组合。
 */
export function useActorDisplayNames(): ComputedRef<ActorDisplayNames> {
  const agentChoices = useConversationAgentChoices();
  const userAgentDirectory = findUserAgentDirectoryPort();
  const pluginsStore = useEnabledPluginsStore();
  const { t } = useLocalization();
  const { workspaceMessage } = useWorkspaceLocalization();
  const { conversationMessage } = useConversationLocalization();
  return computed(() => {
    const pluginNames = new Map(pluginsStore.states.map(state => [state.meta.id, state.meta.name]));
    // 已删除定义的旧 Agent 仍出现在历史对话与改动来源里，用可读的“已退役”名称代替注册表 ID。
    const agentNames = new Map<string, string>([
      ...listRetiredConversationAgentNames(conversationMessage),
      ...agentChoices.value.map(choice => [
        choice.agentId,
        resolveConversationAgentChoiceTextPresentation(choice, t).pillText,
      ] as const),
      ...userAgentDirectory.agents.value.map(agent => [agent.agentId, agent.name] as const),
    ]);
    return {
      pluginName: pluginId => pluginNames.get(pluginId) ?? null,
      // 默认 Agent 不进选择器，名字统一为 Linnya Agent。
      agentName: agentId => resolveProjectOverviewAgentName(agentId, agentNames, workspaceMessage),
    };
  });
}

/** 文档历史里一版的执行者显示名，按项目概览“来源”列的规则（子任务、命令行调用方、插件）。 */
export function useDocumentVersionAuthorName(): ComputedRef<(author: DocumentVersionAuthor) => string> {
  const names = useActorDisplayNames();
  const { workspaceMessage } = useWorkspaceLocalization();
  return computed(() => {
    const current = names.value;
    return author => formatProjectOverviewActor(author.actor, {
      pluginName: author.pluginId ? current.pluginName(author.pluginId) : null,
      agentName: current.agentName(author.agentId),
      rootAgentName: author.rootAgent ? current.agentName(author.rootAgent.agent_id) : null,
      externalExecutor: author.externalExecutor,
    }, workspaceMessage);
  });
}

/** 旧评论或默认 Agent 在正文里可能只存了这些默认名字；无 agentId 时按当前默认 Agent 名显示。 */
const DEFAULT_AGENT_STORED_NAMES = new Set(['Linnya', 'Linnya Agent', 'default', 'AI']);

/**
 * 评论作者的显示名：
 * - 审阅内置与自建角色按编号取当前角色名（内置角色随语言切换）；
 * - 对话与插件 Agent 与项目概览、文档历史同名；
 * - 认不出的编号交给评论界面回退到评论里存下的名字；
 * - 旧评论缺少编号但存了角色名时保留存下的名字；编号和角色名都没有时显示当前默认 Agent 名。
 */
export function useCommentAuthorName(): ComputedRef<CommentAuthorNameResolver> {
  const names = useActorDisplayNames();
  const reviewStore = useReviewStore();
  const { editorMessage } = useEditorLocalization();
  return computed(() => {
    const { agentName } = names.value;
    const reviewAgents = reviewStore.availableAgents;
    const defaultAgentName = agentName(null);
    return author => {
      if (author.kind !== 'agent') return null;
      const storedName = author.name.trim();
      if (author.agentId === null) {
        return !storedName || DEFAULT_AGENT_STORED_NAMES.has(storedName) ? defaultAgentName : null;
      }
      const reviewName = resolveKnownReviewAgentName(author.agentId, reviewAgents, editorMessage);
      if (reviewName) return reviewName;
      const registeredName = agentName(author.agentId);
      if (registeredName !== author.agentId) return registeredName;
      return storedName ? null : defaultAgentName;
    };
  });
}
