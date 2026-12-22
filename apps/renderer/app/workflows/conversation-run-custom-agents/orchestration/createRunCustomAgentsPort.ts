import { watch } from 'vue';
import type { ConversationRunCustomAgent } from '@app/schemas/custom-agent-requests';
import {
  customAgentsClient,
  refreshCustomAgents,
  useCustomAgentLocalization,
  useCustomAgentsStore,
  type CustomAgentMessageResolver,
} from '@/domains/custom-agents';
import { useModelCatalogReadModel } from '@/domains/model-configuration';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { useNotificationStore } from '@/app/notification';
import type {
  RunCustomAgentCard,
  RunCustomAgentsPort,
} from '@/domains/conversation/features/run-custom-agents';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { formatRunCustomAgentChangedFields } from '../functions/formatRunCustomAgentChangedFields';
import { formatRunCustomAgentDetailLine } from '../functions/formatRunCustomAgentDetailLine';
import { resolveRunCustomAgentUndoNotice } from '../functions/resolveRunCustomAgentUndoNotice';

const VIEW = 'view';
const UNDO = 'undo';

interface RunCustomAgentScope {
  readonly conversationId: string;
  readonly rootRunIds: readonly string[];
}

/**
 * 回答末尾“这一轮改了哪些 Agent”的跨域编排：读 App Server 记录的一轮改动，
 * 新建卡片再用 customAgentsClient.get 取说明、项目、模型、权限和技能；查看与撤销都走既有入口。
 */
export function createRunCustomAgentsPort(): RunCustomAgentsPort {
  const scopes = new Map<string, RunCustomAgentScope>();
  const projectByAgent = new Map<string, string | null>();

  function deletedCard(
    item: ConversationRunCustomAgent,
    message: CustomAgentMessageResolver,
  ): RunCustomAgentCard {
    return {
      agentId: item.agent_id,
      name: item.name,
      icon: item.icon,
      color: item.color,
      deleted: true,
      summary: message('customAgents.card.deleted'),
      detail: null,
      actions: [],
    };
  }

  async function toCard(
    item: ConversationRunCustomAgent,
    scope: RunCustomAgentScope,
    message: CustomAgentMessageResolver,
  ): Promise<RunCustomAgentCard> {
    scopes.set(item.agent_id, scope);
    if (item.deleted) return deletedCard(item, message);
    const detailResult = await customAgentsClient.get({ id: item.agent_id });
    if (detailResult.status !== 'ok') return deletedCard(item, message);
    const definition = detailResult.agent.definition;
    projectByAgent.set(item.agent_id, definition.projectIds[0] ?? null);

    const actions: RunCustomAgentCard['actions'] = [
      { id: VIEW, label: message('customAgents.card.view'), variant: 'secondary' },
      ...(item.can_undo
        ? [{ id: UNDO, label: message('customAgents.card.undo'), variant: 'ghost' as const }]
        : []),
    ];
    if (item.action === 'updated') {
      return {
        agentId: item.agent_id,
        name: item.name,
        icon: item.icon,
        color: item.color,
        deleted: false,
        summary: formatRunCustomAgentChangedFields(item.changed_fields, message),
        detail: null,
        actions,
      };
    }

    const projects = useWorkspaceProjectsStore();
    const modelCatalog = useModelCatalogReadModel();
    const projectNames = new Map(projects.projects.map(project => [project.id, project.name] as const));
    const model = definition.model;
    const modelName = model.kind === 'fixed'
      ? modelCatalog.models.value.find(item => item.id === model.modelConfigId)?.display_name
        ?? model.modelConfigId
      : null;
    return {
      agentId: item.agent_id,
      name: item.name,
      icon: item.icon,
      color: item.color,
      deleted: false,
      summary: definition.description,
      detail: formatRunCustomAgentDetailLine({
        projectIds: definition.projectIds,
        resolveProjectName: projectId => projectNames.get(projectId) ?? projectId,
        model,
        modelName,
        permissionCap: definition.permissionCap,
        skills: definition.skills,
      }, message),
      actions,
    };
  }

  async function undo(card: RunCustomAgentCard, message: CustomAgentMessageResolver): Promise<void> {
    const scope = scopes.get(card.agentId);
    if (!scope) return;
    const notifications = useNotificationStore();
    try {
      const result = await customAgentsClient.undoConversationRunChange({
        conversation_id: scope.conversationId,
        root_run_ids: [...scope.rootRunIds],
        agent_id: card.agentId,
      });
      const notice = resolveRunCustomAgentUndoNotice(result, card.name, message);
      if (result.status === 'ok') {
        useCustomAgentsStore().noteChanged();
        void refreshCustomAgents();
      }
      notifications.show(notice.text, notice.tone);
    } catch (error: unknown) {
      console.warn('[RunCustomAgents] 撤销 Agent 改动失败', { agentId: card.agentId, error });
      notifications.show(message('customAgents.error.actionFailed'), 'error');
    }
  }

  return {
    async list(request) {
      const result = await customAgentsClient.listForConversationRuns({
        conversation_id: request.conversationId,
        root_run_ids: [...request.rootRunIds],
      });
      const { customAgentMessage } = useCustomAgentLocalization();
      const scope = {
        conversationId: request.conversationId,
        rootRunIds: [...request.rootRunIds],
      };
      return Promise.all(result.agents.map(item => toCard(item, scope, customAgentMessage)));
    },
    async act(card, actionId) {
      if (actionId === VIEW) {
        await getWorkspaceNavigationPort().openCustomAgents({
          projectId: projectByAgent.get(card.agentId) ?? null,
          agentId: card.agentId,
        });
        return;
      }
      if (actionId === UNDO) {
        const { customAgentMessage } = useCustomAgentLocalization();
        await undo(card, customAgentMessage);
      }
    },
    watch(onChange) {
      const store = useCustomAgentsStore();
      return watch(() => store.changeSeq, () => onChange());
    },
  };
}
