import * as contract from '@app/schemas/custom-agent-requests';
import type { CustomAgent } from '@app/schemas/custom-agents';
import type {
  CustomAgentDetail,
  CustomAgentTombstone,
  CustomAgents,
} from 'src/domains/custom-agents';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

const UI_ACTOR = { kind: 'user' } as const;

function toListItem(agent: CustomAgent): contract.CustomAgentListItem {
  const definition = agent.definition;
  return {
    id: agent.id,
    version: agent.version,
    name: definition.name,
    description: definition.description,
    icon: definition.icon,
    color: definition.color,
    project_ids: definition.projectIds,
    model: definition.model,
    permission_cap: definition.permissionCap,
    updated_at: agent.updatedAt,
    invocable: definition.invocable,
    can_delegate: definition.canDelegate,
  };
}

function toDeletedListItem(agent: CustomAgent) {
  if (agent.deletedAt === null) throw new Error(`已删除列表里的自定义 Agent ${agent.id} 缺少删除时间`);
  return { ...toListItem(agent), deleted_at: agent.deletedAt };
}

function toDetail(detail: CustomAgentDetail): contract.CustomAgentDetail {
  return {
    id: detail.agent.id,
    version: detail.agent.version,
    definition: detail.agent.definition,
    created_by: detail.createdBy,
    created_at: detail.createdAt,
    updated_by: detail.updatedBy,
    updated_at: detail.updatedAt,
    deleted_at: detail.agent.deletedAt,
  };
}

function toTombstone(agent: CustomAgentTombstone) {
  return {
    id: agent.id,
    name: agent.name,
    icon: agent.icon,
    color: agent.color,
    deleted_at: agent.deletedAt,
  };
}

export function registerCustomAgentRequests(
  customAgents: CustomAgents,
  registry: BackendRendererRequestRegistryPort,
): void {
  registry.handle(contract.CUSTOM_AGENTS_LIST_CHANNEL, request => {
    contract.CustomAgentListRequestSchema.parse(request ?? {});
    return contract.CustomAgentListResultSchema.parse({
      agents: customAgents.list({ scope: 'all' }).map(toListItem),
    });
  });
  registry.handle(contract.CUSTOM_AGENTS_GET_CHANNEL, request => {
    const { id } = contract.CustomAgentGetRequestSchema.parse(request);
    const outcome = customAgents.readDetails(id);
    switch (outcome.status) {
      case 'ok':
      case 'deleted':
        return contract.CustomAgentGetResultSchema.parse({
          status: outcome.status,
          agent: toDetail(outcome.detail),
        });
      case 'purged':
        return contract.CustomAgentGetResultSchema.parse({
          status: 'purged',
          agent: toTombstone(outcome.agent),
        });
      case 'not_found':
        return contract.CustomAgentGetResultSchema.parse({ status: 'not_found' });
    }
  });
  registry.handle(contract.CUSTOM_AGENTS_CREATE_CHANNEL, request => {
    const { definition } = contract.CustomAgentCreateRequestSchema.parse(request);
    return contract.CustomAgentMutationResultSchema.parse(
      customAgents.create({ definition, changedBy: UI_ACTOR }),
    );
  });
  registry.handle(contract.CUSTOM_AGENTS_UPDATE_CHANNEL, request => {
    const { id, expected_version, definition } = contract.CustomAgentUpdateRequestSchema.parse(request);
    return contract.CustomAgentMutationResultSchema.parse(
      customAgents.update({ id, expectedVersion: expected_version, definition, changedBy: UI_ACTOR }),
    );
  });
  registry.handle(contract.CUSTOM_AGENTS_DELETE_CHANNEL, request => {
    const { id } = contract.CustomAgentDeleteRequestSchema.parse(request);
    return contract.CustomAgentMutationResultSchema.parse(customAgents.delete({ id }));
  });
  registry.handle(contract.CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL, request => {
    const { id, name } = contract.CustomAgentRestoreDeletedRequestSchema.parse(request);
    return contract.CustomAgentMutationResultSchema.parse(
      customAgents.restoreDeleted({
        id,
        changedBy: UI_ACTOR,
        ...(name === undefined ? {} : { name }),
      }),
    );
  });
  registry.handle(contract.CUSTOM_AGENTS_LIST_DELETED_CHANNEL, request => {
    contract.CustomAgentListDeletedRequestSchema.parse(request ?? {});
    return contract.CustomAgentListDeletedResultSchema.parse({
      agents: customAgents.listRecentlyDeleted().map(toDeletedListItem),
    });
  });
  registry.handle(contract.CUSTOM_AGENTS_VERSIONS_CHANNEL, request => {
    const { id } = contract.CustomAgentVersionsRequestSchema.parse(request);
    const outcome = customAgents.listVersions(id);
    switch (outcome.status) {
      case 'ok':
        return contract.CustomAgentVersionsResultSchema.parse({
          status: 'ok',
          versions: outcome.versions.map(version => ({
            version: version.version,
            created_at: version.createdAt,
            changed_by: version.changedBy,
            restored: version.restoredFrom !== null,
          })),
        });
      case 'purged':
        return contract.CustomAgentVersionsResultSchema.parse({
          status: 'purged',
          agent: toTombstone(outcome.agent),
        });
      case 'not_found':
        return contract.CustomAgentVersionsResultSchema.parse({ status: 'not_found' });
    }
  });
  registry.handle(contract.CUSTOM_AGENTS_VERSION_CHANNEL, request => {
    const { id, version } = contract.CustomAgentVersionRequestSchema.parse(request);
    const outcome = customAgents.readVersion(id, version);
    switch (outcome.status) {
      case 'ok':
        return contract.CustomAgentVersionResultSchema.parse({ status: 'ok', version: outcome.version });
      case 'purged':
        return contract.CustomAgentVersionResultSchema.parse({
          status: 'purged',
          agent: toTombstone(outcome.agent),
        });
      case 'not_found':
        return contract.CustomAgentVersionResultSchema.parse({ status: 'not_found' });
    }
  });
  registry.handle(contract.CUSTOM_AGENTS_RESTORE_VERSION_CHANNEL, request => {
    const { id, version, expected_version } = contract.CustomAgentRestoreVersionRequestSchema.parse(request);
    return contract.CustomAgentMutationResultSchema.parse(
      customAgents.restoreVersion({
        id,
        version,
        expectedVersion: expected_version,
        changedBy: UI_ACTOR,
      }),
    );
  });
  registry.handle(contract.CONVERSATION_RUN_CUSTOM_AGENTS_CHANNEL, request => {
    const { conversation_id, root_run_ids } = contract.ConversationRunCustomAgentsRequestSchema.parse(request);
    return contract.ConversationRunCustomAgentsResultSchema.parse({
      agents: customAgents.listRunChanges({
        conversationId: conversation_id,
        rootRunIds: root_run_ids,
      }).map(change => ({
        agent_id: change.agentId,
        name: change.name,
        icon: change.icon,
        color: change.color,
        action: change.action,
        changed_fields: change.changedFields,
        deleted: change.deleted,
        can_undo: change.canUndo,
        undone: change.undone,
      })),
    });
  });
  registry.handle(contract.CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL, request => {
    const { conversation_id, root_run_ids, agent_id } = contract.ConversationRunCustomAgentsUndoRequestSchema.parse(request);
    return contract.ConversationRunCustomAgentsUndoResultSchema.parse(
      customAgents.undoRunChange({
        conversationId: conversation_id,
        rootRunIds: root_run_ids,
        agentId: agent_id,
        changedBy: UI_ACTOR,
      }),
    );
  });
}
