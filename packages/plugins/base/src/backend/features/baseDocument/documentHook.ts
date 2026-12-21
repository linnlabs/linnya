import { tableCreator } from '../projectManagement/creator';
import type { OpenBaseRecords } from '../../adapters/baseHost';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { createBasePreview, readSmallTable, smallTableText } from './preview';
import type {
  DocumentTypeBackendCreateParams,
  DocumentTypeBackendHook,
  DocumentTypeBackendDuplicateParams,
} from '@plugin/backend/documentTypeBackendHook';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import { isPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { saveWorkspaceNodeTextSnapshot } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { baseFileType, basePluginMeta } from '../../../shared/manifest/basePlugin';
import { projectStructure, emptyBaseDocument, readBaseContent, readStoredContent } from './content';

import { initialLayout } from './initialLayout';
import { copyBaseLayout } from './copyLayout';
import { readRecordClaimReleasePatch } from '../tasks/statusEdit';

export function createBaseDocument(
  params: DocumentTypeBackendCreateParams | DocumentTypeBackendDuplicateParams,
  template?: 'novel' | 'research'
) {
  const { databaseService, workspaceService } = params.context;
  if (!databaseService || !workspaceService) throw new Error('创建多维表格需要工作区文档服务。');
  const db = databaseService.getDb();
  // 新节点、正文和只读快照必须同时可见。复制也在同一事务里读源文档。
  return createWorkspaceWriteTransaction(db, () => {
    const records = createSemanticRecordPort(db, params.projectId);
    const node = workspaceService.createNode({
      type: baseFileType.nodeType,
      projectId: params.projectId,
      parentId: params.parentId,
      name: params.name,
    });
    const tableTagId = records.readOwnedTagId(node.id);
    if (!tableTagId) throw new Error('宿主未分配表文档专属标签。');
    let content;
    if ('sourceDocumentId' in params) {
      if (!params.readCopiedFieldIds) throw new Error('复制表格需要宿主提供字段映射。');
      content = copyBaseLayout(
        db,
        records,
        params.projectId,
        params.sourceDocumentId,
        node.id,
        tableTagId,
        params.readCopiedFieldIds(node.id)
      );
    } else
      content = template
        ? { ...emptyBaseDocument, tableTagId }
        : initialLayout(db, params.projectId, tableTagId);
    db.prepare(
      'INSERT INTO base_documents (node_id, content_json,creator_json) VALUES (?, ?, ?)'
    ).run(node.id, JSON.stringify(content), tableCreator(records.readCaller(), template));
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

export function createBaseDocumentHook(open: OpenBaseRecords): DocumentTypeBackendHook {
  return {
    ownsRecordTag: true,
    readRecordClaimReleasePatch,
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
      return createBaseDocument(params);
    },
    duplicateDocument(params) {
      return createBaseDocument(params);
    },
    readEditorDocument({ db, documentId }) {
      return { content: readBaseContent(db, documentId) };
    },
    readVfsContent({ db, nodeId }) {
      const content = readBaseContent(db, nodeId);
      const text = projectStructure(content);
      const table = readSmallTable(db, nodeId, open);
      return {
        contentType: 'text/plain',
        text: `${text}\n${smallTableText(table)}`,
        metadata: { readOnlyProjection: true, sourceKey: table.sourceKey },
      };
    },
    writeDocument() {
      throw new Error('多维表格的文本投影只读。');
    },
  };
}
