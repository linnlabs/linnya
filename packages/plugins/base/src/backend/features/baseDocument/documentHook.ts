import type { OpenBaseRecords, CreateBaseTableTag } from '../../adapters/baseHost';
import { createBasePreview, readSmallTable, smallTableText } from './preview';
import type {
  DocumentTypeBackendCreateParams,
  DocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import { isPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { saveWorkspaceNodeTextSnapshot } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { baseFileType, basePluginMeta } from '../../../shared/manifest/basePlugin';
import { projectStructure, emptyBaseDocument, readBaseContent, readStoredContent } from './content';

function createBaseDocument(
  params: DocumentTypeBackendCreateParams,
  createTag?: CreateBaseTableTag,
  sourceId?: string
) {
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
    // 副本延用字段身份，表标签则属于新文档。两者不能因复制布局而混为一谈。
    const tableTagId = createTag?.({
      db,
      projectId: params.projectId,
      documentId: node.id,
      name: params.name,
    });
    db.prepare('INSERT INTO base_documents (node_id, content_json) VALUES (?, ?)').run(
      node.id,
      JSON.stringify({ ...content, tableTagId })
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

export function createBaseDocumentHook(
  open: OpenBaseRecords,
  createTag?: CreateBaseTableTag
): DocumentTypeBackendHook {
  return {
    preview: createBasePreview(open),
    readRecordTagIds({ db, documentId }) {
      const content = readStoredContent(db, documentId);
      // 副本和旧表的字段可能来自其他标签；新行需要所有仍然活动的标签。
      const ids = new Set(content.tableTagId ? [content.tableTagId] : []);
      if (content.formatVersion === 2)
        for (const column of content.columns) if (column.tagId) ids.add(column.tagId);
      return [...new Set([...readSemanticTagNames(db, [...ids]).values()].map(tag => tag.id))];
    },
    docType: baseFileType.nodeType,
    displayName: baseFileType.label,
    fileExtension: baseFileType.extension,
    isEnabled: () => isPluginRuntimeEnabled(basePluginMeta.id),
    createDocument(params) {
      if (params.content) throw new Error('多维表格只支持创建空表。');
      return createBaseDocument(params, createTag);
    },
    duplicateDocument(params) {
      return createBaseDocument(params, createTag, params.sourceDocumentId);
    },
    readEditorDocument({ db, documentId }) {
      return { content: readBaseContent(db, documentId) };
    },
    readVfsContent({ db, nodeId }) {
      const content = readBaseContent(db, nodeId);
      const text = projectStructure(content);
      return {
        contentType: 'text/plain',
        text: `${text}\n${smallTableText(readSmallTable(db, nodeId, open))}`,
        metadata: { readOnlyProjection: true },
      };
    },
    writeDocument() {
      throw new Error('多维表格的文本投影只读。');
    },
  };
}
