import {
  notifyWorkspaceDocumentOpened,
  readWorkspaceDocument,
  throwIfFileSessionOpenCancelled,
  type FileTypeLifecycleHandler,
} from '@plugin/renderer/workspaceRuntime';
import { baseFileType } from '../../../shared/manifest/basePlugin';

export const baseFileHandler: FileTypeLifecycleHandler = {
  type: baseFileType.nodeType,
  deferSetFilePathUntilOpen: true,
  async open(session) {
    const target = { documentId: session.documentId };
    throwIfFileSessionOpenCancelled(session);
    // 先让正文 owner 确认格式可读，避免把缺失或损坏的文档显示成空表。
    const read = await readWorkspaceDocument(target);
    if (!read.success) throw new Error(read.error);
    throwIfFileSessionOpenCancelled(session);
    const opened = await notifyWorkspaceDocumentOpened(target);
    if (!opened.success) throw new Error(opened.error);
    throwIfFileSessionOpenCancelled(session);
  },
};
