import {
  notifyWorkspaceDocumentOpened,
  throwIfFileSessionOpenCancelled,
  type FileTypeLifecycleHandler,
} from '@plugin/renderer/workspaceRuntime';
import { openedTable, readTableLayout } from './openedTable';
import { baseFileType } from '../../../shared/manifest/basePlugin';

let components: typeof import('./documentComponents') | undefined;

export async function loadDocumentComponents() {
  // 磁盘插件即使命中模块缓存，再次 import 仍可能跨帧。挂载时直接复用打开阶段拿到的组件。
  components ??= await import('./documentComponents');
  return components;
}

export const baseFileHandler: FileTypeLifecycleHandler = {
  type: baseFileType.nodeType,
  deferSetFilePathUntilOpen: true,
  async open(session) {
    const target = { documentId: session.documentId };
    throwIfFileSessionOpenCancelled(session);
    // 直接跳转可能早于空闲预载。并行读布局和加载页面，让宿主在两者就绪后再切换文档。
    const [layout, documentComponents] = await Promise.all([
      readTableLayout(target.documentId),
      loadDocumentComponents(),
    ]);
    throwIfFileSessionOpenCancelled(session);
    // 读好首屏再让宿主换页，旧表在这段时间保持原样。预读不依赖打开通知，两者并行。
    const [firstWindow, opened] = await Promise.all([
      documentComponents.readFirstWindow(target.documentId, layout),
      notifyWorkspaceDocumentOpened(target),
    ]);
    if (!opened.success) throw new Error(opened.error);
    throwIfFileSessionOpenCancelled(session);
    const parameters = session.payload?.navigationParameters;
    // recordId 是 Host 通用的记录定位参数，工作台等不认识表格的入口也用它打开某一条。
    const rowId =
      parameters &&
      typeof parameters === 'object' &&
      'recordId' in parameters &&
      typeof parameters.recordId === 'string'
        ? parameters.recordId
        : undefined;
    openedTable.value = { documentId: target.documentId, layout, rowId, firstWindow };
  },
  async close(session) {
    if (openedTable.value?.documentId === session.documentId) openedTable.value = null;
  },
};
