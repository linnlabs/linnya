import {
  MarkdownBlockExtractionPreviewSchema,
  MarkdownBlockExtractionResultSchema,
} from '@app/schemas';
import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import type { NoteExtractionPort } from '../definitions/noteExtraction';

export function createNoteExtractionPort(): NoteExtractionPort {
  return {
    preview: async request => MarkdownBlockExtractionPreviewSchema.parse(await window.electronAPI['markdown-block-extraction:preview'](request)),
    extract: async request => MarkdownBlockExtractionResultSchema.parse(await window.electronAPI['markdown-block-extraction:extract'](request)),
    listFolders: async request => {
      const response = await workspaceGateway['list-folders'](request);
      if (!response.success || !response.data) throw new Error(response.success ? 'Folder list missing' : response.error);
      return response.data;
    },
  };
}
