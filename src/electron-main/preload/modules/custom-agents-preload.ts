import type { IpcRenderer } from 'electron';
import * as contract from '@app/schemas/custom-agent-requests';

export function buildCustomAgentsPreloadApi(ipc: IpcRenderer) {
  return {
    list: (): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_LIST_CHANNEL, {}),
    get: (request: contract.CustomAgentGetRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_GET_CHANNEL, request),
    create: (request: contract.CustomAgentCreateRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_CREATE_CHANNEL, request),
    update: (request: contract.CustomAgentUpdateRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_UPDATE_CHANNEL, request),
    delete: (request: contract.CustomAgentDeleteRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_DELETE_CHANNEL, request),
    restoreDeleted: (request: contract.CustomAgentRestoreDeletedRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL, request),
    listDeleted: (): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_LIST_DELETED_CHANNEL, {}),
    versions: (request: contract.CustomAgentVersionsRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_VERSIONS_CHANNEL, request),
    version: (request: contract.CustomAgentVersionRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_VERSION_CHANNEL, request),
    restoreVersion: (request: contract.CustomAgentRestoreVersionRequest): Promise<unknown> => ipc.invoke(contract.CUSTOM_AGENTS_RESTORE_VERSION_CHANNEL, request),
    listForConversationRuns: (request: contract.ConversationRunCustomAgentsRequest): Promise<unknown> => ipc.invoke(contract.CONVERSATION_RUN_CUSTOM_AGENTS_CHANNEL, request),
    undoConversationRunChange: (request: contract.ConversationRunCustomAgentsUndoRequest): Promise<unknown> => ipc.invoke(contract.CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL, request),
    onChanged(listener: () => void): () => void {
      const receive = () => listener();
      ipc.on(contract.CUSTOM_AGENTS_CHANGED_CHANNEL, receive);
      return () => { ipc.removeListener(contract.CUSTOM_AGENTS_CHANGED_CHANNEL, receive); };
    },
  };
}
