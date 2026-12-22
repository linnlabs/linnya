import {
  CustomAgentGetResultSchema,
  CustomAgentListDeletedResultSchema,
  CustomAgentListResultSchema,
  CustomAgentMutationResultSchema,
  CustomAgentVersionResultSchema,
  CustomAgentVersionsResultSchema,
  ConversationRunCustomAgentsResultSchema,
  ConversationRunCustomAgentsUndoResultSchema,
  type ConversationRunCustomAgentsRequest,
  type ConversationRunCustomAgentsUndoRequest,
  type CustomAgentCreateRequest,
  type CustomAgentDeleteRequest,
  type CustomAgentGetRequest,
  type CustomAgentGetResult,
  type CustomAgentListDeletedResult,
  type CustomAgentListResult,
  type CustomAgentMutationResult,
  type CustomAgentRestoreDeletedRequest,
  type CustomAgentRestoreVersionRequest,
  type CustomAgentUpdateRequest,
  type CustomAgentVersionRequest,
  type CustomAgentVersionResult,
  type CustomAgentVersionsRequest,
  type CustomAgentVersionsResult,
} from '@app/schemas/custom-agent-requests';

/**
 * 自定义 Agent 到 App Server 的唯一入口：经 preload 调 channel，结果一律按合同解析。
 * 业务失败以 `{ status: 'failed', code, ... }` 返回，不抛异常。
 */
function api() {
  return window.electronAPI.customAgents;
}

export const customAgentsClient = {
  async list(): Promise<CustomAgentListResult> {
    return CustomAgentListResultSchema.parse(await api().list());
  },
  async listDeleted(): Promise<CustomAgentListDeletedResult> {
    return CustomAgentListDeletedResultSchema.parse(await api().listDeleted());
  },
  async get(request: CustomAgentGetRequest): Promise<CustomAgentGetResult> {
    return CustomAgentGetResultSchema.parse(await api().get(request));
  },
  async create(request: CustomAgentCreateRequest): Promise<CustomAgentMutationResult> {
    return CustomAgentMutationResultSchema.parse(await api().create(request));
  },
  async update(request: CustomAgentUpdateRequest): Promise<CustomAgentMutationResult> {
    return CustomAgentMutationResultSchema.parse(await api().update(request));
  },
  async delete(request: CustomAgentDeleteRequest): Promise<CustomAgentMutationResult> {
    return CustomAgentMutationResultSchema.parse(await api().delete(request));
  },
  async restoreDeleted(request: CustomAgentRestoreDeletedRequest): Promise<CustomAgentMutationResult> {
    return CustomAgentMutationResultSchema.parse(await api().restoreDeleted(request));
  },
  async versions(request: CustomAgentVersionsRequest): Promise<CustomAgentVersionsResult> {
    return CustomAgentVersionsResultSchema.parse(await api().versions(request));
  },
  async version(request: CustomAgentVersionRequest): Promise<CustomAgentVersionResult> {
    return CustomAgentVersionResultSchema.parse(await api().version(request));
  },
  async restoreVersion(request: CustomAgentRestoreVersionRequest): Promise<CustomAgentMutationResult> {
    return CustomAgentMutationResultSchema.parse(await api().restoreVersion(request));
  },
  async listForConversationRuns(request: ConversationRunCustomAgentsRequest) {
    return ConversationRunCustomAgentsResultSchema.parse(await api().listForConversationRuns(request));
  },
  async undoConversationRunChange(request: ConversationRunCustomAgentsUndoRequest) {
    return ConversationRunCustomAgentsUndoResultSchema.parse(await api().undoConversationRunChange(request));
  },
  onChanged(callback: () => void): () => void {
    return api().onChanged(callback);
  },
};
