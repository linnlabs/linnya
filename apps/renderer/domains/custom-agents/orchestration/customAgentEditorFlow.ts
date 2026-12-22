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

export type SaveCustomAgentOutcome =
  | { readonly status: 'saved'; readonly agent: CustomAgent; readonly detail: CustomAgentDetail | null; readonly created: boolean }
  | { readonly status: 'version_conflict'; readonly currentVersion: number }
  | { readonly status: 'deleted' }
  | { readonly status: 'failed'; readonly failure: CustomAgentFailure };

export type ConflictResolutionChoice = 'overwrite' | 'view_latest';

export type ConflictResolutionOutcome =
  | { readonly status: 'overwritten'; readonly agent: CustomAgent; readonly detail: CustomAgentDetail | null }
  | { readonly status: 'loaded_latest'; readonly detail: CustomAgentDetail }
  | { readonly status: 'version_conflict'; readonly currentVersion: number }
  | { readonly status: 'deleted' }
  | { readonly status: 'failed'; readonly failure: CustomAgentFailure };

async function readDetailBestEffort(
  client: CustomAgentEditorClientPort,
  agentId: string,
): Promise<CustomAgentDetail | null> {
  const result = await client.get({ id: agentId });
  return result.status === 'ok' ? result.agent : null;
}

/**
 * 保存新建或编辑中的自定义 Agent，并将业务失败归类为冲突、已删或常规失败。
 */
export async function saveCustomAgentDefinition(
  params: {
    readonly agentId: string | null;
    readonly expectedVersion: number | null;
    readonly definition: CustomAgentDefinition;
  },
  client: CustomAgentEditorClientPort = customAgentsClient,
): Promise<SaveCustomAgentOutcome> {
  const isNew = params.agentId === null;
  const result = isNew
    ? await client.create({ definition: params.definition })
    : await client.update({
        id: params.agentId,
        expected_version: params.expectedVersion ?? 1,
        definition: params.definition,
      });

  if (result.status === 'ok') {
    const detail = await readDetailBestEffort(client, result.agent.id);
    return { status: 'saved', agent: result.agent, detail, created: isNew };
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
 * - overwrite：携带最新版本号重提当前草稿，若期间再次被改仍返回新的 version_conflict；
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
    const detail = await readDetailBestEffort(client, retry.agent.id);
    return { status: 'overwritten', agent: retry.agent, detail };
  }
  if (retry.code === 'version_conflict') {
    return { status: 'version_conflict', currentVersion: retry.currentVersion };
  }
  if (retry.code === 'deleted' || retry.code === 'purged' || retry.code === 'not_found') {
    return { status: 'deleted' };
  }
  return { status: 'failed', failure: retry };
}

export async function deleteCustomAgentById(
  agentId: string,
  client: CustomAgentEditorClientPort = customAgentsClient,
): Promise<CustomAgentMutationResult> {
  return client.delete({ id: agentId });
}

export async function restoreDeletedCustomAgentById(
  agentId: string,
  client: CustomAgentEditorClientPort = customAgentsClient,
): Promise<CustomAgentMutationResult> {
  return client.restoreDeleted({ id: agentId });
}
