import type { OpenBaseRecords } from '../../adapters/baseHost';
import { createBasePreview, readSmallTable, smallTableText } from './preview';
import type {
  DocumentTypeBackendCreateParams,
  DocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import { isPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { saveWorkspaceNodeTextSnapshot } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { baseFileType, basePluginMeta } from '../../../shared/manifest/basePlugin';
import { projectStructure, emptyBaseDocument, readBaseContent, readStoredContent } from './content';

function createBaseDocument(params: DocumentTypeBackendCreateParams, sourceId?: string) {
  const { databaseService, workspaceService } = params.context;
  if (!databaseService || !workspaceService) throw new Error('创建多维表格需要工作区文档服务。');
  const db = databaseService.getDb();
  // 新节点、正文和只读快照必须同时可见。复制也在同一事务里读源文档。
  return createWorkspaceWriteTransaction(db, () => {
    const content = sourceId === undefined ? emptyBaseDocument : readStoredContent(db, sourceId);
    const node = workspaceService.createNode({
      type: baseFileType.nodeType,
      projectId: params.projectId,
      parentId: params.parentId,
      name: params.name,
    });
    db.prepare('INSERT INTO base_documents (node_id, content_json) VALUES (?, ?)').run(
      node.id,
      JSON.stringify(content)
    );
    saveWorkspaceNodeTextSnapshot({
      db,
      nodeId: node.id,
      text: projectStructure(readBaseContent(db, node.id)),
      contentType: 'text/plain',
      sourceNodeType: baseFileType.nodeType,
      sourcePluginId: basePluginMeta.id,
    });
    return { documentId: node.id };
  })();
}

export function createBaseDocumentHook(open?: OpenBaseRecords): DocumentTypeBackendHook {
  return {
    preview: open ? createBasePreview(open) : undefined,
    docType: baseFileType.nodeType,
    displayName: baseFileType.label,
    fileExtension: baseFileType.extension,
    isEnabled: () => isPluginRuntimeEnabled(basePluginMeta.id),
    createDocument(params) {
      if (params.content) throw new Error('多维表格只支持创建空表。');
      return createBaseDocument(params);
    },
    duplicateDocument(params) {
      return createBaseDocument(params, params.sourceDocumentId);
    },
    readEditorDocument({ db, documentId }) {
      return { content: readBaseContent(db, documentId) };
    },
    readVfsContent({ db, nodeId }) {
      const content = readBaseContent(db, nodeId);
      const text = projectStructure(content);
      return {
        contentType: 'text/plain',
        text: open ? `${text}\n${smallTableText(readSmallTable(db, nodeId, open))}` : text,
        metadata: { readOnlyProjection: true },
      };
    },
    writeDocument() {
      throw new Error('多维表格的文本投影只读。');
    },
  };
}
