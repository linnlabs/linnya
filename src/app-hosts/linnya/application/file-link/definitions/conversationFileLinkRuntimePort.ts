import type {
  ConversationFileImageRequest,
  ConversationFileLinkOpenRequest, ConversationFileLinkOpenResult,
  ConversationFileLinkResolution,
  ConversationFileLinkResolveRequest,
  ConversationFileLinkRevealRequest,
} from '@app/schemas';
import type { SupportedImageMediaType } from 'src/shared/media/image-inspection';

export type ConversationFileImageMediaType = SupportedImageMediaType | 'image/svg+xml';

export interface ConversationFileImageContent {
  readonly mediaType: ConversationFileImageMediaType;
  readonly bytes: Buffer;
}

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
  /** 每次都按所属对话重新准入。越界、不存在、不是图片、超限或内容损坏都返回 null。 */
  readImage(request: ConversationFileImageRequest): Promise<ConversationFileImageContent | null>;
}
