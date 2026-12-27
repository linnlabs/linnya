import { observeUserActions } from './observeUserActions';
import type { IpcRenderer } from 'electron';
import {
  CONVERSATION_FILE_LINK_RESOLVE_CHANNEL,
  CONVERSATION_FILE_LINK_REVEAL_CHANNEL,
  CONVERSATION_FILE_LINK_OPEN_CHANNEL,
  type ConversationFileLinkOpenRequest, type ConversationFileLinkOpenResult,
  type ConversationFileLinkResolution,
  type ConversationFileLinkResolveRequest,
  type ConversationFileLinkRevealRequest,
  type OperationResult,
} from '@app/schemas';

export function buildConversationFileLinkPreloadApi(ipcRenderer: IpcRenderer) {
  const consume = observeUserActions('consumeActivation');
  return {
    async openConversationFileLink(request: ConversationFileLinkOpenRequest): Promise<OperationResult<ConversationFileLinkOpenResult>> {
      if (!consume()) return { success: false, error: 'user_interface_required' };
      return ipcRenderer.invoke(CONVERSATION_FILE_LINK_OPEN_CHANNEL, request);
    },
    resolveConversationFileLink: (
      request: ConversationFileLinkResolveRequest,
    ): Promise<OperationResult<ConversationFileLinkResolution>> => (
      ipcRenderer.invoke(CONVERSATION_FILE_LINK_RESOLVE_CHANNEL, request)
    ),
    revealConversationFileLink: (
      request: ConversationFileLinkRevealRequest,
    ): Promise<OperationResult<void>> => (
      ipcRenderer.invoke(CONVERSATION_FILE_LINK_REVEAL_CHANNEL, request)
    ),
  };
}
