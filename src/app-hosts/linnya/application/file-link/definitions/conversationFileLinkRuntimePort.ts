import type {
  ConversationFileLinkOpenRequest, ConversationFileLinkOpenResult,
  ConversationFileLinkResolution,
  ConversationFileLinkResolveRequest,
  ConversationFileLinkRevealRequest,
} from '@app/schemas';

export interface ConversationFileLinkRuntimePort {
  resolve(request: ConversationFileLinkResolveRequest): Promise<ConversationFileLinkResolution>;
  open(
    request: ConversationFileLinkOpenRequest,
    openFile: (absolutePath: string, fileName: string) => Promise<ConversationFileLinkOpenResult>,
  ): Promise<ConversationFileLinkOpenResult>;
  reveal(
    request: ConversationFileLinkRevealRequest,
    revealFile: (absolutePath: string) => Promise<void> | void,
  ): Promise<void>;
}
