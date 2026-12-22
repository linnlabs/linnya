import type { IpcRenderer } from 'electron';
import type { ConversationFileImageRequest } from '@app/schemas';

type MediaOperation = 'image' | 'generated-image' | 'conversation-image' | 'audio';

const mediaLoadPrefix = 'media://load';

function encodeForMediaUrl(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildMediaUrl(operation: MediaOperation, reference: string): string {
  return `${mediaLoadPrefix}/${operation}/${encodeForMediaUrl(reference)}`;
}

function getFileNameFromPath(filePath: string): string {
  return filePath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
}

export function buildMediaUrlPreloadApi(_ipcRenderer: IpcRenderer) {
  return {
    buildImageUrl: (filePath: string) => buildMediaUrl('image', filePath),
    buildGeneratedImageUrl: (imagePath: string) => buildMediaUrl('generated-image', imagePath),
    /** 只带所属对话和 locator，不带本机路径；每次读取都由后端按该对话重新准入。 */
    buildConversationImageUrl: (request: ConversationFileImageRequest) => buildMediaUrl('conversation-image', JSON.stringify({
      conversation_id: request.conversation_id,
      locator: request.locator,
    })),
    buildAudioUrl: (filePath: string) => buildMediaUrl('audio', filePath),
    getFileName: getFileNameFromPath,
  };
}
