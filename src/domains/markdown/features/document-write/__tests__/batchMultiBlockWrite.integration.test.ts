import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MarkdownImageAttrs } from '@app/schemas';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { PENDING_REVISION_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { BLOCK_HISTORY_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema';
import { IMAGE_BLOCK_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import {
  MarkdownDocumentService,
  PendingRevisionApplyService,
  writeMarkdownDocumentFromText,
} from 'src/domains/markdown';
import { bindMarkdownDocumentReferences } from 'src/domains/markdown/features/document-references';
import { bindMarkdownImageOwnership } from 'src/domains/markdown/features/image-content';
import type { MarkdownDocJson } from 'src/domains/markdown/features/normalization/runtime';
import { projectMarkdownEditorPendingRevisions } from 'src/domains/markdown/features/pending-revisions/functions/projectMarkdownEditorPendingRevisions';

function buildParagraphDoc(blocks: readonly { readonly id: string; readonly text: string }[]): MarkdownDocJson {
  return {
    type: 'doc',
    content: blocks.map((block) => ({
      type: 'rootBlock',
      attrs: { id: block.id },
      content: [
        {
          type: 'baseBlock',
          attrs: { id: `${block.id}-inner`, blockType: 'base' },
          content: [{ type: 'text', text: block.text }],
        },
      ],
    })),
  };
}

function getBlockIds(doc: MarkdownDocJson): string[] {
  return doc.content.map((node) => String((node.attrs as Record<string, unknown>)?.id ?? ''));
}

describe('Markdown multi-block batched write invariants', () => {
  let db: Database.Database;
  let projectId: string;
  let docId: string;
  let mdService: MarkdownDocumentService;
  let applyService: PendingRevisionApplyService;
  let refReplaceCalls: number;
  let imageReconcileCalls: number;
  let retainedAssetIds: string[];
  let hasManagedImages: boolean;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const ddl of [
      ...CORE_SCHEMAS,
      ...ASSET_LEDGER_SCHEMAS,
      ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS,
      ...PENDING_REVISION_SCHEMAS,
      ...BLOCK_HISTORY_SCHEMAS,
      ...IMAGE_BLOCK_SCHEMAS,
    ]) {
      db.exec(ddl);
    }
    projectId = 'proj-batch-1';
    db.prepare(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES (?, 'Batch Write', 1, 1)
    `).run(projectId);
    docId = 'doc-batch-1';
    db.prepare(`
      INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at)
      VALUES (?, ?, NULL, 'document', 'batch.md', 1, 1)
    `).run(docId, projectId);

    refReplaceCalls = 0;
    imageReconcileCalls = 0;
    retainedAssetIds = [];
    hasManagedImages = false;

    bindMarkdownDocumentReferences(db, {
      project: ({ content }) => ({ content, bindings: [], unprojectableReferenceIds: [] }),
      hydrate: ({ content }) => content,
      admit: ({ content }) => ({ content, bindings: [] }),
      assertBindings: () => {},
      replace: () => {
        refReplaceCalls += 1;
      },
    });
    bindMarkdownImageOwnership(db, {
      hasManagedImages: () => hasManagedImages,
      reconcile: (_documentId, assetIds) => {
        imageReconcileCalls += 1;
        retainedAssetIds = [...assetIds];
        hasManagedImages = assetIds.length > 0;
      },
    });

    mdService = new MarkdownDocumentService(db);
    applyService = new PendingRevisionApplyService(mdService);
  });

  afterEach(() => {
    db.close();
  });

  it('batches 100 block updates with 0 version inserts and 1 reference/image reconciliation', async () => {
    const initial = Array.from({ length: 100 }, (_, i) => ({
      id: `u-${String(i + 1).padStart(3, '0')}`,
      text: `Original block ${i + 1}`,
    }));
    mdService.createDocument(docId, buildParagraphDoc(initial));
    hasManagedImages = true;
    refReplaceCalls = 0;
    imageReconcileCalls = 0;

    const targetText = Array.from({ length: 100 }, (_, i) => `Updated block ${i + 1}`).join('\n\n');
    const result = await writeMarkdownDocumentFromText({
      documentStore: mdService,
      documentId: docId,
      targetText,
      toolName: 'write_file',
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });

    expect(result.edits).toHaveLength(100);
    expect(result.pendingCount).toBe(100);
    expect(mdService.getLatestVersion(docId)?.version_number).toBe(1);
    expect(refReplaceCalls).toBe(1);
    expect(imageReconcileCalls).toBe(1);
    expect(getBlockIds(mdService.getDocument(docId))).toEqual(initial.map((b) => b.id));
    expect(mdService.getPendingRevisions(docId).every((p) => p.operation === 'update')).toBe(true);
  });

  it('batches 100 new block inserts into exactly 1 document version while preserving prior history', async () => {
    const initial = Array.from({ length: 3 }, (_, i) => ({
      id: `base-${i + 1}`,
      text: `Base block ${i + 1}`,
    }));
    mdService.createDocument(docId, buildParagraphDoc(initial));
    // 再存一条真实历史版本，确保 100 块新增不会挤掉写入前的真实版本。
    mdService.updateDocument(
      docId,
      buildParagraphDoc([
        { id: 'base-1', text: 'Base block 1' },
        { id: 'base-2', text: 'Base block 2' },
        { id: 'base-3', text: 'Base block 3' },
      ]),
    );
    const versionBefore = mdService.getLatestVersion(docId)!.version_number;
    refReplaceCalls = 0;

    const targetLines = [
      'Base block 1',
      'Base block 2',
      'Base block 3',
      ...Array.from({ length: 100 }, (_, i) => `Inserted paragraph ${i + 1}`),
    ];
    const result = await writeMarkdownDocumentFromText({
      documentStore: mdService,
      documentId: docId,
      targetText: targetLines.join('\n\n'),
      toolName: 'write_file',
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });

    expect(result.edits).toHaveLength(100);
    expect(result.edits.every((e) => e.operation === 'insert')).toBe(true);
    expect(mdService.getLatestVersion(docId)?.version_number).toBe(versionBefore + 1);
    expect(refReplaceCalls).toBe(1);

    // 写入前的真实版本 v1 与 v2 仍完整保留。
    const retainedNumbers = (
      db
        .prepare('SELECT version_number FROM document_versions WHERE node_id = ? ORDER BY version_number ASC')
        .all(docId) as Array<{ version_number: number }>
    ).map((r) => r.version_number);
    expect(retainedNumbers).toContain(1);
    expect(retainedNumbers).toContain(versionBefore);
    expect(retainedNumbers).toContain(versionBefore + 1);

    // 103 个块顺序完整，每条 insert pending 保持各自的唯一块 ID 和锚点链。
    const docIds = getBlockIds(mdService.getDocument(docId));
    expect(docIds).toHaveLength(103);
    expect(docIds.slice(0, 3)).toEqual(['base-1', 'base-2', 'base-3']);
    expect(docIds.slice(3)).toEqual(result.edits.map((e) => e.blockId));
  });

  it('preserves independent per-block accept, reject, conflict check, undo, and cancel_insert', async () => {
    const initial = [
      { id: 'b-1', text: 'Alpha' },
      { id: 'b-2', text: 'Beta' },
    ];
    mdService.createDocument(docId, buildParagraphDoc(initial));

    const write1 = await writeMarkdownDocumentFromText({
      documentStore: mdService,
      documentId: docId,
      targetText: ['Alpha revised', 'Beta revised', 'Gamma inserted', 'Delta inserted'].join('\n\n'),
      toolName: 'write_file',
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });
    expect(write1.edits.map((e) => e.operation)).toEqual(['update', 'update', 'insert', 'insert']);
    const gammaId = write1.edits[2]!.blockId;
    const deltaId = write1.edits[3]!.blockId;

    // 过期版本号的普通保存必须被现有冲突检查拒绝。
    await expect(
      applyService.commitEditorRevision({
        documentId: docId,
        expectedVersionNumber: 1,
        expectedPending: [],
        baseline: mdService.getDocument(docId),
      }),
    ).rejects.toThrow();

    // 单独接受 Gamma（新增块），其余 3 条 pending 保持不变。
    const snapshot1 = () => ({
      versionNumber: mdService.getLatestVersion(docId)!.version_number,
      expectedPending: projectMarkdownEditorPendingRevisions(mdService.getPendingRevisions(docId)).map((p) => ({
        id: p.id,
        revision: p.revision,
      })),
    });
    const s1 = snapshot1();
    const afterAcceptGamma = await applyService.commitEditorRevision({
      documentId: docId,
      expectedVersionNumber: s1.versionNumber,
      expectedPending: s1.expectedPending,
      baseline: mdService.getDocument(docId),
      decision: { mode: 'accept', blockId: gammaId },
    });
    expect(afterAcceptGamma.pendingRevisions.map((p) => p.blockId)).toEqual(['b-1', 'b-2', deltaId]);

    // 单独拒绝 b-2（修改块），再单独拒绝 Delta（新增块，连带删除占位块）。
    const s2 = snapshot1();
    const afterRejectB2 = await applyService.commitEditorRevision({
      documentId: docId,
      expectedVersionNumber: s2.versionNumber,
      expectedPending: s2.expectedPending,
      baseline: mdService.getDocument(docId),
      decision: { mode: 'reject', blockId: 'b-2' },
    });
    expect(afterRejectB2.pendingRevisions.map((p) => p.blockId)).toEqual(['b-1', deltaId]);

    const s3 = snapshot1();
    const afterRejectDelta = await applyService.commitEditorRevision({
      documentId: docId,
      expectedVersionNumber: s3.versionNumber,
      expectedPending: s3.expectedPending,
      baseline: mdService.getDocument(docId),
      decision: { mode: 'reject', blockId: deltaId },
    });
    expect(afterRejectDelta.pendingRevisions.map((p) => p.blockId)).toEqual(['b-1']);
    expect(getBlockIds(afterRejectDelta.content)).toEqual(['b-1', 'b-2', gammaId]);

    // 撤销到写入前内容（普通编辑保存）可正常工作并清理孤儿 pending。
    const s4 = snapshot1();
    const restored = await applyService.commitEditorRevision({
      documentId: docId,
      expectedVersionNumber: s4.versionNumber,
      expectedPending: s4.expectedPending,
      baseline: buildParagraphDoc(initial),
    });
    expect(getBlockIds(restored.content)).toEqual(['b-1', 'b-2']);
    expect(restored.pendingRevisions.map((p) => p.blockId)).toEqual(['b-1']);

    // insert + delete 抵消（cancel_insert）在批写内单次版本提交移除占位块。
    const withNewInserts = await writeMarkdownDocumentFromText({
      documentStore: mdService,
      documentId: docId,
      targetText: ['Alpha', 'Beta', 'Temp 1', 'Temp 2'].join('\n\n'),
      toolName: 'write_file',
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });
    expect(withNewInserts.edits.filter((e) => e.operation === 'insert')).toHaveLength(2);
    const vBeforeCancel = mdService.getLatestVersion(docId)!.version_number;
    const afterCancel = await writeMarkdownDocumentFromText({
      documentStore: mdService,
      documentId: docId,
      targetText: ['Alpha', 'Beta'].join('\n\n'),
      toolName: 'write_file',
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });
    expect(afterCancel.cancelledCount).toBe(2);
    expect(afterCancel.pendingCount).toBe(0);
    expect(mdService.getLatestVersion(docId)?.version_number).toBe(vBeforeCancel + 1);
    expect(getBlockIds(mdService.getDocument(docId))).toEqual(['b-1', 'b-2']);
  });

  it('tracks image ownership across batch insert and releases asset after rejection', async () => {
    db.prepare(`
      INSERT INTO assets (id, uri, media_type, storage_status, created_at)
      VALUES ('asset-new-1', 'asset://asset-new-1.png', 'image/png', 'local', 1)
    `).run();
    mdService.createDocument(docId, buildParagraphDoc([{ id: 'b-1', text: 'Intro' }]));
    imageReconcileCalls = 0;

    const admittedImages = new Map<string, MarkdownImageAttrs>([
      [
        'img-admitted-1',
        {
          id: 'img-admitted-1',
          blockType: 'image',
          src: 'asset://asset-new-1.png',
          alt: 'Diagram',
          title: '',
          caption: 'Diagram',
          width: null,
          height: null,
          alignment: 'center',
          uploadedAt: null,
          assetId: 'asset-new-1',
        },
      ],
    ]);

    const res = await writeMarkdownDocumentFromText({
      documentStore: mdService,
      documentId: docId,
      targetText: ['Intro', '![Diagram](linnya-image://img-admitted-1)', 'Conclusion'].join('\n\n'),
      toolName: 'write_file',
      imageSources: admittedImages,
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });
    expect(res.edits).toHaveLength(2);
    expect(imageReconcileCalls).toBe(1);
    expect(retainedAssetIds).toEqual(['asset-new-1']);

    // 拒绝含图片的插入块后，资产归属立即释放。
    const imgBlockId = res.edits[0]!.blockId;
    const latest = mdService.getLatestVersion(docId)!;
    const expectedPending = projectMarkdownEditorPendingRevisions(mdService.getPendingRevisions(docId)).map((p) => ({
      id: p.id,
      revision: p.revision,
    }));
    await applyService.commitEditorRevision({
      documentId: docId,
      expectedVersionNumber: latest.version_number,
      expectedPending,
      baseline: mdService.getDocument(docId),
      decision: { mode: 'reject', blockId: imgBlockId },
    });
    expect(retainedAssetIds).toEqual([]);
  });

  it('rolls back the entire multi-block write atomically when a mid-batch pending write fails', async () => {
    mdService.createDocument(docId, buildParagraphDoc([{ id: 'b-1', text: 'Steady baseline' }]));
    const docBefore = mdService.getDocument(docId);
    const versionBefore = mdService.getLatestVersion(docId)!.version_number;
    const countVersions = () =>
      (db.prepare('SELECT COUNT(*) AS c FROM document_versions WHERE node_id = ?').get(docId) as { c: number }).c;
    const versionsBefore = countVersions();

    db.exec(`
      CREATE TEMP TRIGGER fail_on_block_50
      BEFORE INSERT ON markdown_block_pending_revisions
      WHEN NEW.new_markdown LIKE '%Inserted block 50%'
      BEGIN
        SELECT RAISE(ABORT, 'synthetic-mid-batch-failure');
      END;
    `);

    const targetLines = [
      'Steady baseline',
      ...Array.from({ length: 100 }, (_, i) => `Inserted block ${i + 1}`),
    ];

    await expect(
      writeMarkdownDocumentFromText({
        documentStore: mdService,
        documentId: docId,
        targetText: targetLines.join('\n\n'),
        toolName: 'write_file',
        annotationAdmission: { author: 'ai', meta: { source: 'agent' } },
        touchDocumentUpdatedAt: () => {},
      }),
    ).rejects.toThrow('synthetic-mid-batch-failure');

    expect(mdService.getLatestVersion(docId)?.version_number).toBe(versionBefore);
    expect(countVersions()).toBe(versionsBefore);
    expect(mdService.getDocument(docId)).toEqual(docBefore);
    expect(mdService.getPendingRevisions(docId)).toEqual([]);
  });
});
