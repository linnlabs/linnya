import { useNotificationStore } from '@/app/notification';
import { getCurrentWorkspaceProjectId } from '@plugin/renderer/workspaceRuntime';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { refreshMarkdownDocumentSession, saveMarkdownDocumentSession } from '../../document-session';
import { createNoteExtractionPort } from '../adapters/createNoteExtractionPort';
import { createNoteExtraction } from './noteExtraction';

/** 块菜单和对话框共用的一个实例：同一时间只抽一处。 */
export const editorNoteExtraction = createNoteExtraction({
  port: createNoteExtractionPort(),
  projectId: getCurrentWorkspaceProjectId,
  save: saveMarkdownDocumentSession,
  refresh: refreshMarkdownDocumentSession,
  notify: (message, type) => useNotificationStore().show(message, type),
  message: resolveCurrentEditorMessage,
});
