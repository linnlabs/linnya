import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginWorkspaceDocumentUpdatedPayload } from '@plugin/backend/workspaceRuntime';
import type { DeckSpec } from '@plugin/slides/shared';
import { DECK_LAYOUT_VERSION } from '@plugin/slides/shared/deckSpec';
import {
  PresentationSourceConsistencyError,
  buildPresentationSourceRevision,
  planPresentationSourceCompaction,
  type PresentationStoredSourceRevision,
} from '../features/presentationSourceHistory';
import {
  type PresentationCommitOptions,
  PresentationStaleBaseError,
  PresentationDraftConflictError,
  PresentationManualEditCommandConflictError,
} from './definitions/presentationRepository';
import { PRESENTATION_MANUAL_EDIT_SCHEMAS } from '../features/presentationManualEditing';
import { PresentationDraftRepository } from './repositories/PresentationDraftRepository';
import { PresentationRepository } from './repositories/PresentationRepository';
import { PRESENTATION_DOCUMENT_SCHEMAS } from './schemas/presentation.schema';

const SOURCE_V1 = [
  'const slide = createSlide();',
  'const title = createText({ content: "Revision 1" });',
  'slide.add(title);',
  'compose({ title: "Revision 1", slides: [slide] });',
].join('\n');

function makeDeckSpec(title: string): DeckSpec {
  return {
    title,
    layout: '16x9',
    slides: [{
      slideNumber: 1,
      spec: {
        type: 'structured',
        elements: [{
          type: 'title',
          content: title,
          position: { x: 0.5, y: 0.5, w: 9, h: 1 },
        }],
      },
    }],
  };
}

function installWorkspaceSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE workspace_nodes (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    );
    CREATE TABLE workspace_node_text_snapshots (
      node_id TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      text TEXT NOT NULL,
      metadata_json TEXT,
      source_plugin_id TEXT,
      source_node_type TEXT,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (node_id) REFERENCES workspace_nodes(id) ON DELETE CASCADE
    );
  `);
  for (const ddl of PRESENTATION_DOCUMENT_SCHEMAS) {
    db.exec(ddl);
  }
  for (const ddl of PRESENTATION_MANUAL_EDIT_SCHEMAS) db.exec(ddl);
}

function insertWorkspaceNode(db: Database.Database, nodeId: string): void {
  db.prepare(`
    INSERT INTO workspace_nodes (id, project_id, type, name, created_at, updated_at)
    VALUES (?, 'project-1', 'presentation', 'deck.slides', 1, 1)
  `).run(nodeId);
}

async function flushPublish(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('PresentationRepository current materialization and source revisions', () => {
  let db: Database.Database;
  let repo: PresentationRepository;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    installWorkspaceSchema(db);
    repo = new PresentationRepository(db);
  });

  it('按新建时间由近到远列出声明过 theme.direction 的方向，未声明的稿子不计', async () => {
    const decks: Array<[string, string | null, number]> = [
      ['deck-old', 'risograph', 100],
      ['deck-plain', null, 200],
      ['deck-new', 'museum-label', 300],
    ];
    for (const [nodeId, cardId, createdAt] of decks) {
      insertWorkspaceNode(db, nodeId);
      const deck = makeDeckSpec(nodeId);
      if (cardId) {
        deck.theme = {
          direction: {
            drawId: `${nodeId}-1`,
            cardId,
            palette: { backgrounds: ['#F2E6D0'], ink: '#1A1A1A', accents: ['#E8442E'] },
            fonts: ['Georgia'],
          },
        };
      }
      await repo.createPresentation(nodeId, deck, {
        pptxBuffer: Buffer.from('pptx'),
        deckSource: SOURCE_V1,
        origin: 'codegen',
      });
      db.prepare('UPDATE presentation_documents SET created_at = ? WHERE node_id = ?').run(createdAt, nodeId);
    }

    await expect(repo.listRecentDirectionUses(10)).resolves.toEqual([
      { cardId: 'museum-label', accent: '#E8442E' },
      { cardId: 'risograph', accent: '#E8442E' },
    ]);
    await expect(repo.listRecentDirectionUses(1)).resolves.toHaveLength(1);

    // 用灵感做的稿子记下灵感编号和封面写法，和手法卡的稿子按同一时间线排。
    insertWorkspaceNode(db, 'deck-inspired');
    const inspired = makeDeckSpec('deck-inspired');
    inspired.theme = {
      direction: {
        drawId: 'deck-inspired-1',
        inspiration: { id: 'exhibit-dark', version: 1, cover: 'spotlight' },
        palette: { backgrounds: ['#111916'], ink: '#ECE7DC', accents: ['#6AA58F'] },
        imagePalette: { source: 'inspiration' },
        fonts: ['SimSun'],
      },
    };
    await repo.createPresentation('deck-inspired', inspired, {
      pptxBuffer: Buffer.from('pptx'),
      deckSource: SOURCE_V1,
      origin: 'codegen',
    });
    db.prepare('UPDATE presentation_documents SET created_at = ? WHERE node_id = ?').run(400, 'deck-inspired');
    await expect(repo.listRecentDirectionUses(2)).resolves.toEqual([
      { inspirationId: 'exhibit-dark', inspirationCover: 'spotlight', accent: '#6AA58F' },
      { cardId: 'museum-label', accent: '#E8442E' },
    ]);
  });

  it('原子创建 current document、首个 checkpoint 与源码文本快照', async () => {
    insertWorkspaceNode(db, 'deck-1');
    const result = await repo.createPresentation('deck-1', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      authorId: 'author-1',
      origin: 'codegen',
    });

    expect(result.revision).toBe(1);
    expect(result.revisionId).toMatch(/^[0-9a-f-]{36}$/);
    const document = await repo.getPresentation('deck-1');
    expect(document).toMatchObject({
      currentRevisionId: result.revisionId,
      currentRevision: 1,
      deckSource: SOURCE_V1,
      title: 'Revision 1',
      slideCount: 1,
      authorId: 'author-1',
    });
    expect(document?.pptxArtifact).toMatchObject({
      state: 'ready',
      revisionId: result.revisionId,
    });
    expect(document?.pptxArtifact.state === 'ready'
      && document.pptxArtifact.buffer.equals(Buffer.from('pptx-v1'))).toBe(true);
    await expect(repo.getPresentationIdentity('deck-1')).resolves.toEqual({
      nodeId: 'deck-1',
      currentRevisionId: result.revisionId,
      currentRevision: 1,
      sourceHash: document?.sourceHash,
    });
    await expect(repo.getPresentationPreviewSource('deck-1')).resolves.toEqual({
      nodeId: 'deck-1',
      currentRevisionId: result.revisionId,
      currentRevision: 1,
      deckSpec: makeDeckSpec('Revision 1'),
      title: 'Revision 1',
    });
    await expect(repo.getPresentationRenderSource('deck-1')).resolves.toEqual({
      nodeId: 'deck-1',
      currentRevisionId: result.revisionId,
      currentRevision: 1,
      deckSource: SOURCE_V1,
      deckSpec: makeDeckSpec('Revision 1'),
      title: 'Revision 1',
    });

    const revisions = await repo.listRevisions('deck-1');
    expect(revisions).toEqual([
      expect.objectContaining({
        revisionId: result.revisionId,
        revision: 1,
        parentRevisionId: null,
        storageKind: 'checkpoint',
        patchBytes: 0,
        origin: 'codegen',
      }),
    ]);
    expect(await repo.getRevisionSource('deck-1', 1)).toBe(SOURCE_V1);
    expect(db.prepare(
      'SELECT text FROM workspace_node_text_snapshots WHERE node_id = ?',
    ).pluck().get('deck-1')).toBe(SOURCE_V1);
  });

  it('自定义画布以 DeckSpec 保存完整事实，并在摘要列保存 canonical key', async () => {
    insertWorkspaceNode(db, 'deck-custom');
    const deck = makeDeckSpec('Vertical');
    deck.layout = { width: 5.625, height: 10, unit: 'in' };

    await repo.createPresentation('deck-custom', deck, {
      pptxBuffer: Buffer.from('pptx-custom'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });

    expect((await repo.getPresentation('deck-custom'))?.deckSpec.layout).toEqual({
      width: 5.625,
      height: 10,
      unit: 'in',
    });
    expect(db.prepare(
      'SELECT layout FROM presentation_documents WHERE node_id = ?',
    ).pluck().get('deck-custom')).toBe('custom:5143500x9144000');
  });

  it('视图读取捕获同一 current 与有效 draft，不把旧基线草稿带入新修订', async () => {
    insertWorkspaceNode(db, 'deck-view');
    await repo.createPresentation('deck-view', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx'), deckSource: SOURCE_V1, origin: 'codegen',
    });
    const base = await repo.getPresentation('deck-view');
    if (!base) throw new Error('Missing fixture document');
    const drafts = new PresentationDraftRepository(db);
    drafts.upsert('deck-view', 'broken source', base, 'Invalid source', 'slides.codegen.compose_contract');
    const captured = await repo.getPresentationViewSource('deck-view');
    expect(captured).toMatchObject({ currentRevisionId: base.currentRevisionId, deckSource: SOURCE_V1,
      buildState: { state: 'draft', versionId: base.currentRevisionId, sourceHash: base.sourceHash,
        draftStatus: { baseVersionId: base.currentRevisionId, errorSummary: 'Invalid source' } } });
    expect(captured?.draftSourceHash).not.toBe(base.sourceHash);
    const next = await repo.commitPresentation('deck-view', makeDeckSpec('Revision 2'), {
      baseRevisionId: base.currentRevisionId, baseRevision: 1, deckSource: SOURCE_V1 + '\n// next',
      pptxBuffer: Buffer.from('pptx-2'), origin: 'codegen',
    });
    expect(captured?.buildState.state).toBe('draft');
    expect(captured?.currentRevision).toBe(1);
    const current = await repo.getPresentationViewSource('deck-view');
    expect(current?.buildState).toMatchObject({ state: 'ready', versionId: next.revisionId, versionNumber: 2 });
    expect(current?.draftSourceHash).toBeUndefined();
  });

  it('提交只覆盖一行 current，并追加可精确重建的轻量源码 revision', async () => {
    insertWorkspaceNode(db, 'deck-2');
    const created = await repo.createPresentation('deck-2', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    const sourceV2 = SOURCE_V1.replaceAll('Revision 1', 'Revision 2');
    const committed = await repo.commitPresentation('deck-2', makeDeckSpec('Revision 2'), {
      pptxBuffer: Buffer.from('pptx-v2'),
      deckSource: sourceV2,
      baseRevisionId: created.revisionId,
      baseRevision: created.revision,
      origin: 'codegen',
    });

    expect(committed.revision).toBe(2);
    expect(db.prepare('SELECT COUNT(*) FROM presentation_documents').pluck().get()).toBe(1);
    expect(db.prepare('SELECT COUNT(*) FROM presentation_revisions').pluck().get()).toBe(2);
    expect(await repo.getRevisionSource('deck-2', 1)).toBe(SOURCE_V1);
    expect(await repo.getRevisionSource('deck-2', 2)).toBe(sourceV2);
    expect((await repo.listRevisions('deck-2'))[0]).toMatchObject({
      revision: 2,
      parentRevisionId: created.revisionId,
      storageKind: 'patch',
      origin: 'codegen',
    });

    const revisionColumns = db.prepare('PRAGMA table_info(presentation_revisions)').all();
    expect(revisionColumns).not.toContainEqual(expect.objectContaining({ name: 'deck_spec_json' }));
    expect(revisionColumns).not.toContainEqual(expect.objectContaining({ name: 'pptx_buffer' }));
  });

  it('延迟 artifact 的新 revision 不暴露旧 PPTX，并以 current revision CAS 附着', async () => {
    insertWorkspaceNode(db, 'deck-deferred');
    const created = await repo.createPresentation('deck-deferred', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    const committed = await repo.commitPresentation(
      'deck-deferred',
      makeDeckSpec('Revision 2'),
      {
        deferPptx: true,
        deckSource: SOURCE_V1.replaceAll('Revision 1', 'Revision 2'),
        baseRevisionId: created.revisionId,
        baseRevision: 1,
        origin: 'edit',
        revisionContext: 'inherit_base',
      },
    );

    await expect(repo.getPresentationPptxArtifactSource('deck-deferred')).resolves.toMatchObject({
      currentRevisionId: committed.revisionId,
      artifact: { state: 'deferred' },
    });
    expect(await repo.savePresentationPptxArtifact(
      'deck-deferred',
      created.revisionId,
      Buffer.from('stale'),
    )).toBe(false);
    expect(await repo.savePresentationPptxArtifact(
      'deck-deferred',
      committed.revisionId,
      Buffer.from('pptx-v2'),
    )).toBe(true);
    const artifact = await repo.getPresentationPptxArtifactSource('deck-deferred');
    expect(artifact?.artifact.state === 'ready'
      && artifact.artifact.buffer.equals(Buffer.from('pptx-v2'))).toBe(true);
  });

  it('排版合同升级只替换 current revision 的物化并作废 PPTX，不追加 revision', async () => {
    insertWorkspaceNode(db, 'deck-layout');
    const created = await repo.createPresentation('deck-layout', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    await expect(repo.getPresentationLayoutState('deck-layout')).resolves.toEqual({
      currentRevisionId: created.revisionId,
      layoutVersion: null,
    });

    const refreshed = { ...makeDeckSpec('Revision 1'), layoutVersion: DECK_LAYOUT_VERSION };
    expect(await repo.refreshPresentationDeckSpec('deck-layout', 'other-revision', refreshed)).toBe(false);
    expect(await repo.refreshPresentationDeckSpec('deck-layout', created.revisionId, refreshed)).toBe(true);

    await expect(repo.getPresentationLayoutState('deck-layout')).resolves.toEqual({
      currentRevisionId: created.revisionId,
      layoutVersion: DECK_LAYOUT_VERSION,
    });
    await expect(repo.getPresentationRenderSource('deck-layout')).resolves.toMatchObject({
      currentRevisionId: created.revisionId,
      currentRevision: 1,
      deckSource: SOURCE_V1,
      deckSpec: { layoutVersion: DECK_LAYOUT_VERSION },
    });
    await expect(repo.getPresentationPptxArtifactSource('deck-layout')).resolves.toMatchObject({
      artifact: { state: 'deferred' },
    });
    expect(await repo.listRevisions('deck-layout')).toHaveLength(1);
    await expect(repo.getPresentationLayoutState('missing')).resolves.toBeNull();
  });

  it('拒绝 stale base，且不会追加孤立 revision', async () => {
    insertWorkspaceNode(db, 'deck-3');
    const created = await repo.createPresentation('deck-3', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    const sourceV2 = SOURCE_V1.replaceAll('Revision 1', 'Revision 2');
    await repo.commitPresentation('deck-3', makeDeckSpec('Revision 2'), {
      pptxBuffer: Buffer.from('pptx-v2'),
      deckSource: sourceV2,
      baseRevisionId: created.revisionId,
      baseRevision: 1,
      origin: 'codegen',
    });

    await expect(repo.commitPresentation('deck-3', makeDeckSpec('Stale'), {
      pptxBuffer: Buffer.from('stale'),
      deckSource: SOURCE_V1.replaceAll('Revision 1', 'Stale'),
      baseRevisionId: created.revisionId,
      baseRevision: 1,
      origin: 'codegen',
    })).rejects.toBeInstanceOf(PresentationStaleBaseError);
    expect(db.prepare('SELECT COUNT(*) FROM presentation_revisions').pluck().get()).toBe(2);
  });

  it('人工提交在最终事务拒绝当前 base 上的新 draft', async () => {
    insertWorkspaceNode(db, 'deck-manual-draft');
    const created = await repo.createPresentation('deck-manual-draft', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    db.prepare(`
      INSERT INTO presentation_drafts (
        node_id, deck_source, source_hash, base_revision_id, base_revision,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run('deck-manual-draft', SOURCE_V1, 'draft-hash', created.revisionId, 1, 1, 1);

    await expect(repo.commitPresentation('deck-manual-draft', makeDeckSpec('Revision 2'), {
      pptxBuffer: Buffer.from('pptx-v2'),
      deckSource: SOURCE_V1.replaceAll('Revision 1', 'Revision 2'),
      baseRevisionId: created.revisionId,
      baseRevision: 1,
      origin: 'edit',
      expectedDraftState: 'absent',
    })).rejects.toBeInstanceOf(PresentationDraftConflictError);
    expect(await repo.listRevisions('deck-manual-draft')).toHaveLength(1);
  });

  it('人工 command receipt 与 revision 同事务保存并幂等返回', async () => {
    insertWorkspaceNode(db, 'deck-manual-receipt');
    const created = await repo.createPresentation('deck-manual-receipt', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    const options: PresentationCommitOptions = {
      pptxBuffer: Buffer.from('pptx-v2'),
      deckSource: SOURCE_V1.replaceAll('Revision 1', 'Revision 2'),
      baseRevisionId: created.revisionId,
      baseRevision: 1,
      origin: 'edit',
      expectedDraftState: 'absent',
      manualEditReceipt: { commandId: 'command-1', payloadDigest: 'digest-1' },
    };

    const committed = await repo.commitPresentation(
      'deck-manual-receipt',
      makeDeckSpec('Revision 2'),
      options,
    );
    expect(await repo.getManualEditReceipt('command-1')).toMatchObject({
      commandId: 'command-1',
      nodeId: 'deck-manual-receipt',
      payloadDigest: 'digest-1',
      revisionId: committed.revisionId,
      revision: 2,
    });

    await expect(repo.commitPresentation(
      'deck-manual-receipt',
      makeDeckSpec('Ignored duplicate'),
      options,
    )).resolves.toEqual(committed);
    expect(await repo.listRevisions('deck-manual-receipt')).toHaveLength(2);

    await expect(repo.commitPresentation('deck-manual-receipt', makeDeckSpec('Conflict'), {
      ...options,
      manualEditReceipt: { commandId: 'command-1', payloadDigest: 'different' },
    })).rejects.toBeInstanceOf(PresentationManualEditCommandConflictError);
  });

  it('第 25 个 revision 写 checkpoint，前后源码都可重建', async () => {
    insertWorkspaceNode(db, 'deck-25');
    let current = await repo.createPresentation('deck-25', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    let source = SOURCE_V1;
    for (let revision = 2; revision <= 25; revision += 1) {
      source = source.replace(`Revision ${revision - 1}`, `Revision ${revision}`);
      current = await repo.commitPresentation('deck-25', makeDeckSpec(`Revision ${revision}`), {
        pptxBuffer: Buffer.from(`pptx-${revision}`),
        deckSource: source,
        baseRevisionId: current.revisionId,
        baseRevision: current.revision,
        origin: 'codegen',
      });
    }

    expect((await repo.listRevisions('deck-25'))[0]).toMatchObject({
      revision: 25,
      storageKind: 'checkpoint',
    });
    expect(await repo.getRevisionSource('deck-25', 24)).toContain('Revision 24');
    expect(await repo.getRevisionSource('deck-25', 25)).toContain('Revision 25');
  });

  it('hash 损坏时显式报告存储一致性错误', async () => {
    insertWorkspaceNode(db, 'deck-corrupt');
    await repo.createPresentation('deck-corrupt', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    db.prepare(
      "UPDATE presentation_revisions SET source_hash = 'tampered' WHERE node_id = ? AND revision = 1",
    ).run('deck-corrupt');

    await expect(repo.getRevisionSource('deck-corrupt', 1))
      .rejects.toBeInstanceOf(PresentationSourceConsistencyError);
  });

  it('真实仓储读取稀疏链后仍可追加和恢复，版本身份与 current 不倒退', async () => {
    insertWorkspaceNode(db, 'deck-sparse');
    let current = await repo.createPresentation('deck-sparse', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-1'), deckSource: SOURCE_V1, origin: 'create',
    });
    const chain: PresentationStoredSourceRevision[] = [];
    let parentSource: string | null = null;
    let accumulatedPatchBytes = 0;
    for (let revision = 1; revision <= 30; revision += 1) {
      const source = SOURCE_V1.replaceAll('Revision 1', `Revision ${revision}`);
      const parentRevisionId = revision === 1 ? null : current.revisionId;
      if (revision > 1) {
        current = await repo.commitPresentation('deck-sparse', makeDeckSpec(`Revision ${revision}`), {
          pptxBuffer: Buffer.from(`pptx-${revision}`), deckSource: source,
          baseRevisionId: current.revisionId, baseRevision: current.revision, origin: 'edit',
        });
      }
      const payload = buildPresentationSourceRevision({ revision, source, parentSource, accumulatedPatchBytes });
      chain.push({ ...payload, revision, revisionId: current.revisionId, parentRevisionId });
      parentSource = source;
      accumulatedPatchBytes = payload.storageKind === 'checkpoint' ? 0 : accumulatedPatchBytes + payload.patchBytes;
    }
    const before = await repo.listRevisions('deck-sparse');
    const keep = chain.filter(row => [1, 10, 26, 30].includes(row.revision)).map(row => row.revisionId);
    const plan = planPresentationSourceCompaction(chain, keep);
    // 仅测试 fixture 写入新链；生产删除还必须先完成 revision 资产引用与 CAS 编排。
    db.transaction(() => {
      const update = db.prepare(`UPDATE presentation_revisions SET parent_revision_id = ?, base_source_hash = ?,
        storage_kind = ?, source_checkpoint = ?, source_patch = ?, patch_bytes = ? WHERE id = ?`);
      for (const row of plan.retained) {
        update.run(row.parentRevisionId, row.baseSourceHash, row.storageKind, row.sourceCheckpoint, row.sourcePatch, row.patchBytes, row.revisionId);
      }
      const remove = db.prepare('DELETE FROM presentation_revisions WHERE id = ?');
      for (const id of [...plan.removedRevisionIds].reverse()) remove.run(id);
    }).immediate();

    for (const row of plan.retained) {
      expect(await repo.getRevisionSource('deck-sparse', row.revision))
        .toBe(SOURCE_V1.replaceAll('Revision 1', `Revision ${row.revision}`));
      const metadata = (await repo.listRevisions('deck-sparse')).find(item => item.revisionId === row.revisionId);
      const original = before.find(item => item.revisionId === row.revisionId);
      expect(metadata).toMatchObject({ createdAt: original?.createdAt, origin: original?.origin, sourceHash: original?.sourceHash });
    }
    expect(await repo.getRevisionSource('deck-sparse', 29)).toBeNull();
    const restored = await repo.commitPresentation('deck-sparse', makeDeckSpec('Revision 10'), {
      pptxBuffer: Buffer.from('restored-pptx'), deckSource: SOURCE_V1.replaceAll('Revision 1', 'Revision 10'),
      baseRevisionId: current.revisionId, baseRevision: current.revision, origin: 'restore',
    });
    expect(restored.revision).toBe(31);
    expect(await repo.getRevisionSource('deck-sparse', 31)).toContain('Revision 10');
    expect((await repo.getPresentation('deck-sparse'))?.currentRevisionId).toBe(restored.revisionId);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('事务后半段失败时 current 与 revision 一起回滚', async () => {
    insertWorkspaceNode(db, 'deck-rollback');
    const created = await repo.createPresentation('deck-rollback', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    db.exec(`
      CREATE TRIGGER reject_workspace_touch
      BEFORE UPDATE ON workspace_nodes
      BEGIN
        SELECT RAISE(ABORT, 'workspace touch rejected');
      END
    `);

    await expect(repo.commitPresentation('deck-rollback', makeDeckSpec('Revision 2'), {
      pptxBuffer: Buffer.from('pptx-v2'),
      deckSource: SOURCE_V1.replaceAll('Revision 1', 'Revision 2'),
      baseRevisionId: created.revisionId,
      baseRevision: 1,
      origin: 'codegen',
    })).rejects.toThrow('workspace touch rejected');
    expect((await repo.getPresentation('deck-rollback'))?.currentRevision).toBe(1);
    expect(db.prepare('SELECT COUNT(*) FROM presentation_revisions').pluck().get()).toBe(1);
  });

  it('提交完成后保持既有 document.updated 对外事件合同', async () => {
    const publishDocumentUpdated = vi.fn<(payload: PluginWorkspaceDocumentUpdatedPayload) => void>();
    repo = new PresentationRepository(db, { publishDocumentUpdated });
    insertWorkspaceNode(db, 'deck-event');
    const created = await repo.createPresentation('deck-event', makeDeckSpec('Revision 1'), {
      pptxBuffer: Buffer.from('pptx-v1'),
      deckSource: SOURCE_V1,
      origin: 'create',
    });
    await repo.commitPresentation('deck-event', makeDeckSpec('Revision 2'), {
      pptxBuffer: Buffer.from('pptx-v2'),
      deckSource: SOURCE_V1.replaceAll('Revision 1', 'Revision 2'),
      baseRevisionId: created.revisionId,
      baseRevision: 1,
      origin: 'codegen',
    });
    await flushPublish();

    expect(publishDocumentUpdated).toHaveBeenLastCalledWith({
      projectId: 'project-1',
      documentId: 'deck-event',
      nodeType: 'presentation',
      mutationKind: 'version',
      versionNumber: 2,
    });
  });
});
