// @vitest-environment jsdom
import Database from 'better-sqlite3';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as editorIds from 'src/shared/utils/idUtils';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from '../../../document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { PENDING_REVISION_SCHEMAS } from '../../../document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { BLOCK_HISTORY_SCHEMAS } from '../../../document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema';
import { IMAGE_BLOCK_SCHEMAS } from '../../../document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import { MarkdownDocumentService } from '../../../document-storage';
import { workspaceMarkdownSchemaLite as schema, validateMarkdownDocJson } from '../../../normalization/schemaLite';
import { writeMarkdownDocumentFromText } from '../../../document-write';
import { PendingRevisionApplyService } from '../pendingRevisionApplyService';
import { UniqueIdsExtension, ensureUniqueIdsPluginKey } from '../../../../../../../apps/renderer/domains/editor/extensions/core/UniqueIdsExtension';
import { CitationFeatureExtension, citationAutoMaintainPluginKey } from '../../../../../../../apps/renderer/domains/editor/features/citation/extension/CitationFeatureExtension';
import { markDocumentLoadProjectionTransaction, markPendingRevisionProjectionTransaction } from '../../../../../../../apps/renderer/domains/editor/core/transactions/editorTransactionMeta';
import { readRevisionBaseline } from '../../../../../../../apps/renderer/domains/editor/features/Revision/functions/revisionProjectionBaseline';
import { rebaseEditorDocument } from '../../../../../../../apps/renderer/domains/editor/functions/rebaseEditorDocument';

const databases: Database.Database[] = [];
const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  databases.splice(0).forEach(db => db.close());
});

function setup() {
  const db = new Database(':memory:');
  databases.push(db);
  db.pragma('foreign_keys = ON');
  for (const sql of [
    ...CORE_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS,
    ...IMAGE_BLOCK_SCHEMAS, ...PENDING_REVISION_SCHEMAS, ...BLOCK_HISTORY_SCHEMAS,
  ]) db.exec(sql);
  db.prepare("INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at) VALUES ('doc', NULL, NULL, 'document', 'test', 1, 1)").run();
  const store = new MarkdownDocumentService(db);
  store.createDocument('doc', validateMarkdownDocJson({
    type: 'doc', content: [{
      type: 'rootBlock', attrs: { id: 'root-11111111' }, content: [{
        type: 'baseBlock', attrs: { id: 'block-11111111' }, content: [
          { type: 'text', text: '已有正文 ' },
          { type: 'citationNode', attrs: {
            citationId: 'citation-11111111', ref: 'Abc234', sourceType: 'web',
            sourceId: 'https://example.com/report', url: 'https://example.com/report',
            title: 'Original source', snippet: 'Original excerpt',
          } },
        ],
      }],
    }],
  }));
  // 通过正式扩展管理器取得实际插件；状态使用后台与 Editor 共有的持久化 schema。
  const editor = new Editor({ element: null, extensions: [StarterKit, UniqueIdsExtension, CitationFeatureExtension] });
  editors.push(editor);
  const plugins = editor.extensionManager.plugins.filter(plugin =>
    plugin.spec.key === ensureUniqueIdsPluginKey || plugin.spec.key === citationAutoMaintainPluginKey);
  expect(plugins).toHaveLength(2);
  const load = () => {
    const raw = schema.nodeFromJSON(store.getDocument('doc'));
    const state = EditorState.create({ doc: raw, plugins });
    return { raw, state: state.applyTransaction(markDocumentLoadProjectionTransaction(state.tr)).state };
  };
  return { store, load, apply: new PendingRevisionApplyService(store) };
}

async function createPendingInsert(store: MarkdownDocumentService) {
  const result = await writeMarkdownDocumentFromText({
    documentStore: store, documentId: 'doc', toolName: 'write_file',
    targetText: '已有正文 [@Abc234]\n\n新增段落',
    annotationAdmission: { author: 'AI', meta: { source: 'agent' } },
    touchDocumentUpdatedAt: () => undefined,
  });
  expect(result.edits).toHaveLength(1);
  expect(result.edits[0]?.operation).toBe('insert');
  const revision = store.getPendingRevisions('doc')[0];
  const version = store.getLatestVersion('doc');
  if (!revision || !version) throw new Error('Missing pending insert fixture');
  return { revision, version };
}

describe('pending insert → cold editor load → projection baseline → accept', () => {
  it('接受两条新增提议时避开原文和同批已分配的子块 ID，重开不修写正文', async () => {
    const { store, load, apply } = setup();
    await writeMarkdownDocumentFromText({
      documentStore: store, documentId: 'doc', toolName: 'write_file',
      targetText: '已有正文 [@Abc234]\n\n新增甲\n\n新增乙',
      annotationAdmission: { author: 'AI', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => undefined,
    });
    const { raw } = load();
    const pendings = store.getPendingRevisions('doc');
    expect(pendings).toHaveLength(2);
    const version = store.getLatestVersion('doc');
    if (!version) throw new Error('Missing revision baseline');
    const child = vi.spyOn(editorIds, 'generateEditorBlockId');
    try {
      for (const id of ['11111111', '22222222', '22222222', '33333333']) {
        child.mockReturnValueOnce('block-' + id);
      }
      await apply.commitEditorRevision({
        documentId: 'doc', expectedVersionNumber: version.version_number,
        expectedPending: pendings.map(({ id, revision }) => ({ id, revision })),
        baseline: store.getDocument('doc'), decision: { mode: 'accept' },
      });
    } finally {
      child.mockRestore();
    }
    const reopened = load();
    expect(reopened.raw.child(0).eq(raw.child(0))).toBe(true);
    expect(reopened.raw.content.content.map(root => root.attrs.id))
      .toEqual(raw.content.content.map(root => root.attrs.id));
    const ids = reopened.raw.content.content.map(root => root.firstChild?.attrs.id);
    expect(new Set(ids).size).toBe(3);
    expect(reopened.raw.child(1).textContent).toBe('新增甲');
    expect(reopened.raw.child(2).textContent).toBe('新增乙');
    // 引文插件可在末尾补参考文献，原文与两条新增正文都不应触发 ID 修写。
    reopened.raw.forEach((root, _offset, index) => {
      expect(reopened.state.doc.child(index).eq(root)).toBe(true);
    });
    expect(store.getPendingRevisions('doc')).toEqual([]);
  });

  it('批量接受为后面的图片保留身份，缺少来源时前面的文字也不得提交', async () => {
    const { store, apply } = setup();
    const { revision, version } = await createPendingInsert(store);
    const imageId = 'block-87654321';
    const baseline = store.getDocument('doc');
    // 保留新增占位，按先正文、后图片的次序写入这批提议。
    store.clearPendingRevision('doc', revision.target_block_id);
    store.setPendingRevision('doc', 'root-11111111', '替换文字', 'tool', { operation: 'update' });
    function acceptAll() {
      return apply.commitEditorRevision({
        documentId: 'doc', expectedVersionNumber: version.version_number,
        expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
        baseline, decision: { mode: 'accept' },
      });
    }
    const imageText = '![说明](linnya-image://' + imageId + ')';
    store.setPendingRevision('doc', revision.target_block_id, imageText, 'tool', { operation: 'insert' });
    const child = vi.spyOn(editorIds, 'generateEditorBlockId');
    try {
      child.mockReturnValueOnce(imageId);
      await expect(acceptAll()).rejects.toThrow('MARKDOWN_IMAGE_INVALID');
      expect(store.getDocument('doc')).toEqual(baseline);
      expect(store.getPendingRevisions('doc')).toHaveLength(2);

      store.setPendingRevision('doc', revision.target_block_id, imageText, 'tool', {
        operation: 'insert', image: { id: imageId, src: 'media://figure.png' },
      });
      child.mockReturnValueOnce(imageId);
      await acceptAll();
    } finally {
      child.mockRestore();
    }
    const [paragraph, image] = store.getDocument('doc').content;
    expect(paragraph.content?.[0]?.attrs?.id).not.toBe(imageId);
    expect(image.content?.[0]).toMatchObject({
      type: 'imageBlock', attrs: { id: imageId, src: 'media://figure.png', caption: '说明' },
    });
  });

  it('无需先保存即可接受含引用文档的新段落，冷加载不改写占位块身份', async () => {
    const { store, load, apply } = setup();
    const { revision, version } = await createPendingInsert(store);
    const { raw, state } = load();
    expect(state.doc.lastChild?.firstChild?.type.name).toBe('bibliographyBlock');
    const baselineRoot = state.doc.child(1);
    const position = state.doc.child(0).nodeSize + 2;
    const tr = state.tr.insertText('新增段落', position);
    tr.addMark(position, position + 4, schema.marks.revisionMark.create({ revisionId: revision.id, changeType: 'insert' }));
    const projected = state.applyTransaction(markPendingRevisionProjectionTransaction(tr)).state;
    const local = readRevisionBaseline(projected.doc, new Map([
      [revision.target_block_id, { baseline: baselineRoot, projected: projected.doc.child(1) }],
    ]), new Map());
    expect(local.eq(state.doc)).toBe(true);
    const baseline = rebaseEditorDocument(raw, local, raw);
    const accepted = await apply.commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: version.version_number,
      expectedPending: [{ id: revision.id, revision: revision.revision }],
      baseline: baseline.toJSON(), decision: { mode: 'accept' },
    });
    expect(baselineRoot.firstChild?.attrs.id).toBe(raw.child(1).firstChild?.attrs.id);
    expect(accepted.content.content[1]?.content?.[0]?.content?.[0]?.text).toBe('新增段落');
    expect(schema.nodeFromJSON(accepted.content).child(0).eq(raw.child(0))).toBe(true);
    expect(store.getPendingRevisions('doc')).toEqual([]);
    const reopened = load();
    expect(reopened.state.doc.eq(reopened.raw)).toBe(true);
  });

  it('占位块中确有本地输入时仍拒绝 Accept，保留正文版本与 pending', async () => {
    const { store, load, apply } = setup();
    const { revision, version } = await createPendingInsert(store);
    const { raw, state } = load();
    const local = state.applyTransaction(state.tr.insertText('用户输入', state.doc.child(0).nodeSize + 2)).state.doc;
    await expect(apply.commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: version.version_number,
      expectedPending: [{ id: revision.id, revision: revision.revision }],
      baseline: rebaseEditorDocument(raw, local, raw).toJSON(), decision: { mode: 'accept' },
    })).rejects.toThrow('本地编辑与待接受的修订在同一块重叠');
    expect(store.getLatestVersion('doc')?.version_number).toBe(version.version_number);
    expect(schema.nodeFromJSON(store.getDocument('doc')).eq(raw)).toBe(true);
    expect(store.getPendingRevisions('doc')).toEqual([revision]);
  });

  it('旧版 <uuid>-inner 占位 ID 冷加载后保持不变，未编辑的占位块可直接接受修订', async () => {
    const { store, load, apply } = setup();
    const { revision } = await createPendingInsert(store);
    const legacy = store.getDocument('doc');
    const inner = legacy.content[1]?.content?.[0];
    if (!inner) throw new Error('Missing legacy placeholder fixture');
    const legacyId = `${revision.target_block_id}-inner`;
    inner.attrs = { ...inner.attrs, id: legacyId };
    store.updateDocument('doc', legacy);
    const version = store.getLatestVersion('doc');
    if (!version) throw new Error('Missing legacy version');
    const { raw, state } = load();
    // 后端已接纳的 id 不按格式改名：改名会让 Accept 的严格基线比较把未编辑的占位块误判为本地修改。
    expect(state.doc.child(1).child(0).attrs.id).toBe(legacyId);
    const accepted = await apply.commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: version.version_number,
      expectedPending: [{ id: revision.id, revision: revision.revision }],
      baseline: rebaseEditorDocument(raw, state.doc, raw).toJSON(), decision: { mode: 'accept' },
    });
    expect(schema.nodeFromJSON(accepted.content).child(1).textContent).toBe('新增段落');
    expect(store.getPendingRevisions('doc')).toEqual([]);
  });
});
