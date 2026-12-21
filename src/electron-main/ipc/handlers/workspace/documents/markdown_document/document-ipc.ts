import { recordScopedDocumentAction } from 'src/domains/action-ledger';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import {
  MarkdownRevisionRequestSchema,
  createOperationFailure,
  createUserFacingMessage,
} from '@app/schemas';
/**
 * @file src/electron-main/ipc/handlers/documents/markdown_document/document-ipc.ts
 * @description 文档读写 IPC 通道处理器（按 node.type 路由）与 MarkdownDocument 专属操作。
 */

import {
  MarkdownDocumentContentError,
  PendingRevisionApplyService,
  importPendingMarkdownRootBlock,
} from 'src/domains/markdown';
import { DocumentReferenceError } from 'src/domains/document-references';
import type { BackendRuntimeOwner } from '../../../../../../app-hosts/linnya/backend-runtime/orchestration/backendRuntimeOwner';
import { WorkspaceService } from '../../../../../services/workspace/workspace';
import { Logger } from '../../../../../../shared/logger';
import { createWorkspaceMutationPublisher } from '../../../../../../features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { createWorkspaceDocumentUpdatedEvent } from '../../../../../../features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { readWorkspaceEditorDocument } from '../../../../../../features/workspace/document-editor/orchestration/readWorkspaceEditorDocument';
import { writeWorkspaceEditorDocument } from '../../../../../../features/workspace/document-editor/orchestration/writeWorkspaceEditorDocument';
import { createWorkspaceDocumentEditorProviderResolver } from '../../../../../../app-hosts/linnya/adapters/document-editor/createWorkspaceDocumentEditorProviderResolver';
import {
  BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES,
  isBackendRendererJsonValue,
  type BackendRendererIpcStyleRegistrarPort,
} from '../../../../../../app-hosts/linnya/adapters/backend-renderer-requests';

const logger = new Logger('DocumentIPC');
type MarkdownDocumentRuntimeOwner = {
  getServices(): Pick<ReturnType<BackendRuntimeOwner['getServices']>, 'databaseService'>;
};

export function registerMarkdownDocumentHandlers(
  runtimeOwner: MarkdownDocumentRuntimeOwner,
  ipcMain: BackendRendererIpcStyleRegistrarPort,
): void {
  logger.info('🔌 [IPC-LIFECYCLE] REGISTER | Registering Document IPC handlers (with type routing)...');

  const services = runtimeOwner.getServices();
  const databaseService = services.databaseService;
  const workspaceMutationPublisher = createWorkspaceMutationPublisher();

  if (!databaseService) {
    logger.error('🔌 [IPC-LIFECYCLE] REGISTER | ❌ DatabaseService not available!');
    throw new Error('DatabaseService not available for Document handlers');
  }

  // ============================================================================
  // 文档 Editor 操作由 Workspace feature 确认节点，Host provider 负责文档类型分派。
  // ============================================================================

  /**
   * 读取文档内容。
   * 这里只保留 IPC admission 和结果封装，不解释 Markdown 或插件内部格式。
   */
  ipcMain.handle('workspace:read-document', async (event, { documentId, acceptJsonBytes }) => {
    try {
      const db = databaseService.getDb();

      const workspaceService = new WorkspaceService(db);
      const result = await readWorkspaceEditorDocument({
        documentId,
        workspaceService,
        resolveProvider: createWorkspaceDocumentEditorProviderResolver({
          db,
          mutationPublisher: workspaceMutationPublisher,
        }),
      });

      const response = { success: true, data: result };
      // 跨 Main 和 contextBridge 逐节点复制长文代价高。先按原响应检查完整图的容量和类型，
      // 只有主动接收字节的会话才合并传输；带扩展值的结果仍由通用 codec 处理。
      if (acceptJsonBytes === true && result.versionNumber !== undefined && isBackendRendererJsonValue(response)) {
        return { success: true, data: Buffer.from(JSON.stringify(result)) };
      }
      return response;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('[workspace:read-document] Error:', error);
      if (error instanceof MarkdownDocumentContentError) {
        // 单篇正文坏了：告诉用户是读取错误还是格式错误，不能让编辑器显示成空文档。
        return createOperationFailure(message, createUserFacingMessage(
          error.failure === 'unreadable'
            ? 'workspace.fileManager.markdown.contentUnreadable'
            : 'workspace.fileManager.markdown.contentInvalidFormat',
          { diagnostic: message },
        ));
      }
      return { success: false, error: message };
    }
  });

  /**
   * 保存文档内容。
   * 路由逻辑同 read-document。
   */
  ipcMain.handle('workspace:save-document', async (event, { documentId, content }) => {
    try {
      const db = databaseService.getDb();

      const workspaceService = new WorkspaceService(db);
      const result = await writeWorkspaceEditorDocument({
        documentId,
        content,
        workspaceService,
        resolveProvider: createWorkspaceDocumentEditorProviderResolver({
          db,
          mutationPublisher: workspaceMutationPublisher,
        }),
      });
      logger.info(`[workspace:save-document] editor content saved: nodeId=${documentId}, version=${result.versionNumber ?? 'n/a'}`);
      return { success: true };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('[workspace:save-document] Error:', error);
      return { success: false, error: message };
    }
  });

  ipcMain.handle('workspace:commit-markdown-revision', async (_event, input: unknown) => {
    try {
      const request = MarkdownRevisionRequestSchema.parse(input);
      const db = databaseService.getDb();
      const node = new WorkspaceService(db).getNode(request.documentId);
      if (node?.type !== 'document') throw new Error('Markdown document not found');
      const service = new PendingRevisionApplyService(createMarkdownDocumentStore(db));
      const recordChange = (before: number, after: number) => {
        if (node.project_id) recordScopedDocumentAction(db, {
          projectId: node.project_id, documentId: node.id, documentType: node.type, action: 'update',
          beforeRef: String(before), afterRef: String(after),
        });
      };
      const result = 'rootIndex' in request
        ? service.commitRootEdit(request, (snapshot, contentJson) => {
            // 只回传一块也必须保证下一次完整打开仍能通过传输预算。
            if (!isBackendRendererJsonValue({ success: true, data: snapshot })) throw new Error('Markdown snapshot is not JSON');
            // 重开时只有 data 会编码成二进制。用已入库的规范 JSON 替换 null 的长度，避免再序列化整篇长文。
            const envelope = JSON.stringify({ ...snapshot, content: null });
            const bytes = Buffer.byteLength(envelope) - 'null'.length + Buffer.byteLength(contentJson);
            if (bytes > BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES) {
              throw new Error('Markdown 快照超过桌面传输容量上限');
            }
          }, recordChange)
        : await service.commitEditorRevision(request, recordChange);
      if ('status' in result && result.status === 'stale') return { success: true, data: result };
      const event = createWorkspaceDocumentUpdatedEvent({
        node, mutationKind: 'version', versionNumber: result.versionNumber, source: 'user',
      });
      workspaceMutationPublisher.publish(event);
      return { success: true, data: 'status' in result ? { ...result, mutationId: event.mutationId } : result };
    } catch (error: unknown) {
      logger.error('[workspace:commit-markdown-revision] Commit failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      // 正文里新出现的引用指向已删除或其他项目的文档时，引用准入会拒绝整篇保存，之后每次自动保存都会失败。
      // 这是用户能自己修的状态（删掉那个引用即可），所以给可读原因；其余引用错误是程序状态问题，保留原文便于排查。
      if (error instanceof DocumentReferenceError && (error.code === 'target_not_found' || error.code === 'outside_project')) {
        return createOperationFailure(message, createUserFacingMessage(
          'workspace.fileManager.markdown.referenceNotSavable',
          { diagnostic: message },
        ));
      }
      return { success: false, error: message };
    }
  });

  // ============================================================================
  // Pending Revisions（AI 修订意图）操作
  // ============================================================================

  /**
   * 批量写入 pending revisions（同一文档下多个块）
   *
   * 仅供开发期种子批量注入。生产修订由 Agent 写入或文档会话提交，不能通过此通道恢复撤销标记。
   * 返回成功写入的条数。
   */
  ipcMain.handle(
    'workspace:set-pending-revisions-batch',
    async (
      event,
      { documentId, revisions }: {
        documentId: string;
        revisions: Array<{
          blockId: string;
          newMarkdown: string;
          source?: 'ai' | 'user' | 'tool';
          meta?: Record<string, unknown>;
        }>;
      }
    ) => {
      try {
        const db = databaseService.getDb();
        const documentService = createMarkdownDocumentStore(db);

        for (const rev of revisions) {
          await importPendingMarkdownRootBlock(rev.newMarkdown);
        }
        documentService.runInTransaction(() => {
          for (const rev of revisions) {
            documentService.setPendingRevision(
              documentId,
              rev.blockId,
              rev.newMarkdown,
              rev.source ?? 'user',
              rev.meta
            );
          }
        });

        return {
          success: true,
          data: { writtenCount: revisions.length, totalRequested: revisions.length, errors: [] },
        };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error('[workspace:set-pending-revisions-batch] Error:', error);
        return { success: false, error: message };
      }
    }
  );

  logger.info('✅ [IPC-LIFECYCLE] REGISTER | MarkdownDocument IPC handlers registered.');
}
