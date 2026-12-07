import {
  notifyWorkspaceDocumentOpened,
  throwIfFileSessionOpenCancelled,
  type FileTypeLifecycleHandler,
} from '@plugin/renderer/workspaceRuntime';
import { openedTable, readTableLayout } from './openedTable';
import { baseFileType } from '../../../shared/manifest/basePlugin';

export const baseFileHandler: FileTypeLifecycleHandler = {
  type: baseFileType.nodeType,
  deferSetFilePathUntilOpen: true,
  async open(session) {
    const target = { documentId: session.documentId };
    throwIfFileSessionOpenCancelled(session);
    // 先让正文 owner 确认格式可读，避免把缺失或损坏的文档显示成空表。
    const layout = await readTableLayout(target.documentId);
    throwIfFileSessionOpenCancelled(session);
    const opened = await notifyWorkspaceDocumentOpened(target);
    if (!opened.success) throw new Error(opened.error);
    throwIfFileSessionOpenCancelled(session);
    const parameters = session.payload?.navigationParameters;
    const rowId =
      parameters &&
      typeof parameters === 'object' &&
      'rowId' in parameters &&
      typeof parameters.rowId === 'string'
        ? parameters.rowId
        : undefined;
    openedTable.value = { documentId: target.documentId, layout, rowId };
  },
  async close(session) {
    if (openedTable.value?.documentId === session.documentId) openedTable.value = null;
  },
};
