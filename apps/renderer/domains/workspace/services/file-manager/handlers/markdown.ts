/**
 * @file Markdown 文件类型的 lifecycle handler
 * 
 * @description
 * 此模块实现 Markdown 文档的打开和保存逻辑。
 * 
 * 职责:
 * - 从后端加载 Markdown 文档内容
 * - 挂载编辑器（通过 EditorContext）
 * - 序列化并保存文档内容到后端
 * - 处理保存失败、通知等细节
 * 
 * 设计说明:
 * 此 handler 需要与 `EditorContext` 组件协作。
 * - 打开时: 通过 workspaceGateway 加载内容，编辑器自动挂载（通过 fileStore.setFilePath 触发）
 * - 保存时: 从全局编辑器实例获取内容，序列化后通过 workspaceGateway 保存
 */

import { isFileSessionOpenCancelledError, throwIfFileSessionOpenCancelled } from '../functions/fileSessionCancellation';
import type { FileTypeLifecycleHandler, FileSessionDescriptor, FileSaveContext } from '../definitions/fileSession';
import { useFileStore } from '@/app/active-document';
import { useUIStore } from '../../../../../shared/stores/ui';
import { documentSaveNotificationKey, useNotificationStore } from '@/app/notification';
import { getMarkdownDocumentEditorRuntimePort } from '../../../../../shared/ports/markdownDocumentEditorRuntimePort';
import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import { resolveCurrentWorkspaceMessage } from '../../../functions/resolveCurrentWorkspaceMessage';
import { resolveWorkspaceOperationFailure } from '../../../functions/resolveWorkspaceOperationFailure';
import { parseUserFacingMessage } from '@app/schemas';

/**
 * Markdown 文件 Handler 实现
 */
export const markdownHandler: FileTypeLifecycleHandler = {
  type: 'markdown',

  /**
   * 打开 Markdown 文档
   * 
   * 流程:
   * 等待外壳就绪，交给文档会话安装本次打开的快照。只有成功装入才通知打开完成。
   */
  async open(session: FileSessionDescriptor): Promise<void> {
    const fileStore = useFileStore();
    const uiStore = useUIStore();
    const notificationStore = useNotificationStore();

    try {
      fileStore.setLoading(true);
      console.log(`[MarkdownHandler] Opening markdown document: ${session.documentId}`);

      // 中文说明：file-manager 只负责文件生命周期，不再根据 UI 视图决定导航。
      // 文档 surface 的位置与挂载由 workspaceNavigation 在调用 activateFileSession 前完成。
      const editor = await getMarkdownDocumentEditorRuntimePort().waitForReadyEditor({
        signal: session.openSignal,
      });
      throwIfFileSessionOpenCancelled(session);

      const { documentLoaderService } = await import('@app/services/documentLoaderService');
      await documentLoaderService.loadDocument({
        documentId: session.documentId,
        documentName: session.displayName ?? resolveCurrentWorkspaceMessage('workspace.fileManager.markdown.untitledDocument'),
        editor,
        stores: { fileStore, uiStore, notificationStore },
        documentType: 'markdown',
        openSignal: session.openSignal,
        throwIfCancelled: () => throwIfFileSessionOpenCancelled(session),
      });
      throwIfFileSessionOpenCancelled(session);

      await workspaceGateway['notify-document-opened']({ documentId: session.documentId });
      throwIfFileSessionOpenCancelled(session);
    } catch (error) {
      if (isFileSessionOpenCancelledError(error)) {
        throw error;
      }
      console.error('[MarkdownHandler] Failed to open markdown document:', error);
      const userMessage = error instanceof Error
        ? parseUserFacingMessage(Reflect.get(error, 'userMessage')) ?? undefined
        : undefined;
      notificationStore.show(
        resolveWorkspaceOperationFailure(
          { error: error instanceof Error ? error.message : String(error), userMessage },
          resolveCurrentWorkspaceMessage,
          'workspace.fileManager.markdown.openFailed',
        ),
        'error',
      );
      throw error;
    } finally {
      fileStore.setLoading(false);
    }
  },

  /**
   * 保存 Markdown 文档
   * 
   * 流程:
   * 1. 获取当前编辑器实例
   * 2. 从编辑器获取 JSON 内容
   * 3. 序列化内容
   * 4. 通过 workspaceGateway 调用后端保存
   * 5. 按已提交的快照更新 dirty，失败时保留通知
   */
  async save(context: FileSaveContext): Promise<boolean> {
    const fileStore = useFileStore();
    const notificationStore = useNotificationStore();
    const { session, reason } = context;

    const editor = getMarkdownDocumentEditorRuntimePort().getReadyEditor();
    // 原位源码草稿和正在写的评论还不属于正文。主动保存或离开文档时先等它们写进去，再判断正文是否需要落库。
    // 定时保存只写已提交的正文，不能在用户输入到一半时关闭源码框。
    if (editor && reason !== 'auto') {
      const { flushMarkdownSourceDraft, settleMarkdownCommentDraft } = await import('../../../../editor/features/document-session');
      if (!await flushMarkdownSourceDraft(editor)) return false;
      // 写评论写到一半按保存，是想存正文，不是要发出这条评论，输入框留着。
      if (reason !== 'manual' && !settleMarkdownCommentDraft(editor)) return false;
    }

    // 检查是否需要跳过保存
    if (!fileStore.isDirty && reason !== 'manual') {
      // 文件未修改且不是手动保存，跳过
      return true;
    }

    if (!editor) {
      console.error('[MarkdownHandler] Editor instance not available');
      notificationStore.show(
        resolveCurrentWorkspaceMessage('workspace.fileManager.markdown.editorUnavailable'),
        'error',
        { recoveryKey: documentSaveNotificationKey(session.documentId) },
      );
      return false;
    }

    if (!session.documentId) {
      console.error('[MarkdownHandler] No document ID in session');
      notificationStore.show(
        resolveCurrentWorkspaceMessage('workspace.fileManager.markdown.documentIdMissing'),
        'error',
        { recoveryKey: documentSaveNotificationKey(session.documentId) },
      );
      return false;
    }

    fileStore.setSaving(true);
    try {
      const { saveMarkdownDocumentSession } = await import('../../../../editor/features/document-session');
      await saveMarkdownDocumentSession(editor, session.documentId);
      return true;
    } catch (error) {
      console.error(`[MarkdownHandler] IPC save failed (${reason}):`, error);
      // 后端给了用户可读原因时（如正文里有无法保存的引用）显示它，不显示后台原文；
      // 其余失败沿用错误文字（会话层抛出的冲突、已关闭等提示本身就是给用户看的）。
      const userMessage = error instanceof Error
        ? parseUserFacingMessage(Reflect.get(error, 'userMessage')) ?? undefined
        : undefined;
      notificationStore.show(
        userMessage
          ? resolveWorkspaceOperationFailure(
              { error: error instanceof Error ? error.message : String(error), userMessage },
              resolveCurrentWorkspaceMessage,
              'workspace.fileManager.save.exception',
            )
          : error instanceof Error ? error.message : resolveCurrentWorkspaceMessage('workspace.fileManager.save.exception'),
        'error',
        { recoveryKey: documentSaveNotificationKey(session.documentId) },
      );
      return false;
    } finally {
      fileStore.setSaving(false);
    }
  },

  /**
   * 关闭 Markdown 文档（清理逻辑）
   */
  async close(session: FileSessionDescriptor): Promise<void> {
    console.log(`[MarkdownHandler] Closing markdown document: ${session.documentId}`);
    const editor = useUIStore().getEditor();
    if (editor && session.documentId) {
      const { closeMarkdownDocumentSession } = await import('../../../../editor/features/document-session');
      await closeMarkdownDocumentSession(editor, session.documentId);
    }
  },
};
