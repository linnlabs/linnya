import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type {
  CustomAgentDetail,
  CustomAgentGetResult,
  CustomAgentMutationResult,
} from '@app/schemas/custom-agent-requests';
import { customAgentsClient } from '../adapters/customAgentsClient';
import type { CustomAgentFailure } from '../functions/customAgentErrors';

export interface CustomAgentEditorClientPort {
  readonly get: (request: { id: string }) => Promise<CustomAgentGetResult>;
  readonly create: (request: { definition: CustomAgentDefinition }) => Promise<CustomAgentMutationResult>;
  readonly update: (request: {
    id: string;
    expected_version: number;
    definition: CustomAgentDefinition;
  }) => Promise<CustomAgentMutationResult>;
  readonly delete: (request: { id: string }) => Promise<CustomAgentMutationResult>;
  readonly restoreDeleted: (request: { id: string }) => Promise<CustomAgentMutationResult>;
}

export type SaveCustomAgentRequest =
  | {
      readonly mode: 'create';
      readonly definition: CustomAgentDefinition;
    }
  | {
      readonly mode: 'update';
      readonly agentId: string;
      readonly expectedVersion: number;
      readonly definition: CustomAgentDefinition;
    };

export type SaveCustomAgentOutcome =
  | { readonly status: 'saved'; readonly agent: CustomAgent; readonly detail: CustomAgentDetail; readonly created: boolean }
  | { readonly status: 'version_conflict'; readonly currentVersion: number }
  | { readonly status: 'deleted' }
  | { readonly status: 'failed'; readonly failure: CustomAgentFailure };

export type ConflictResolutionChoice = 'overwrite' | 'view_latest';

export type ConflictResolutionOutcome =
  | { readonly status: 'overwritten'; readonly agent: CustomAgent; readonly detail: CustomAgentDetail }
  | { readonly status: 'loaded_latest'; readonly detail: CustomAgentDetail }
  | { readonly status: 'version_conflict'; readonly currentVersion: number }
  | { readonly status: 'deleted' }
  | { readonly status: 'failed'; readonly failure: CustomAgentFailure };

/**
 * 保存新建或编辑中的自定义 Agent，保存成功后读取详情作为新的页面基准；
 * 若此时详情已读不到，说明刚被别处删除，统一按已删处理。
 */
export async function saveCustomAgentDefinition(
  params: SaveCustomAgentRequest,
  client: CustomAgentEditorClientPort = customAgentsClient,
): Promise<SaveCustomAgentOutcome> {
  const result = params.mode === 'create'
    ? await client.create({ definition: params.definition })
    : await client.update({
        id: params.agentId,
        expected_version: params.expectedVersion,
        definition: params.definition,
      });

  if (result.status === 'ok') {
    const detailResult = await client.get({ id: result.agent.id });
    if (detailResult.status !== 'ok') {
      return { status: 'deleted' };
    }
    return {
      status: 'saved',
      agent: result.agent,
      detail: detailResult.agent,
      created: params.mode === 'create',
    };
  }
  if (result.code === 'version_conflict') {
    return { status: 'version_conflict', currentVersion: result.currentVersion };
  }
  if (result.code === 'deleted' || result.code === 'purged' || result.code === 'not_found') {
    return { status: 'deleted' };
  }
  return { status: 'failed', failure: result };
}

/**
 * 处理保存时的版本冲突：
 * - overwrite：携带最新版本号重提当前草稿，保存后再读详情，读不到按已删处理；
 * - view_latest：放弃当前未保存改动并拉取服务端最新版。
 */
export async function resolveCustomAgentVersionConflict(
  params: {
    readonly choice: ConflictResolutionChoice;
    readonly agentId: string;
    readonly currentVersion: number;
    readonly definition: CustomAgentDefinition;
  },
  client: CustomAgentEditorClientPort = customAgentsClient,
): Promise<ConflictResolutionOutcome> {
  if (params.choice === 'view_latest') {
    const latest = await client.get({ id: params.agentId });
    if (latest.status === 'ok') {
      return { status: 'loaded_latest', detail: latest.agent };
    }
    return { status: 'deleted' };
  }

  const retry = await client.update({
    id: params.agentId,
    expected_version: params.currentVersion,
    definition: params.definition,
  });
  if (retry.status === 'ok') {
    const detailResult = await client.get({ id: retry.agent.id });
    if (detailResult.status !== 'ok') {
      return { status: 'deleted' };
    }
    return { status: 'overwritten', agent: retry.agent, detail: detailResult.agent };
  }
  if (retry.code === 'version_conflict') {
    return { status: 'version_conflict', currentVersion: retry.currentVersion };
  }
  if (retry.code === 'deleted' || retry.code === 'purged' || retry.code === 'not_found') {
    return { status: 'deleted' };
  }
  return { status: 'failed', failure: retry };
}
