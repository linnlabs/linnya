import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { generateKeyBetween } from 'fractional-indexing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentDiffDomainSummarySchema } from '@app/schemas/document-version-diff';
import { DocumentHistoryError } from '@plugin/backend/documentHistory';
import { DocumentVersionDiffError } from '@plugin/backend/documentVersionDiff';
import { createDocumentReferenceMarkdownRuntime } from '@plugin/backend/documentReferences';
import type { RendererPluginPushEnvelope } from '@plugin/backend/pluginRendererPush';
import { installPluginHostTestRuntime, resetPluginHostTestRuntime } from '@plugin/backend/testRuntime';
import type { PluginToolContext } from '@plugin/backend/toolRuntime';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { backendPlugin } from '../../../index';
import { canvasPluginMigrations } from '../../../persistence/migrations';
import { createCanvasVersionDiffCapability } from '../../../adapters/createCanvasVersionDiffCapability';
import { createCanvasDocumentHook } from '../../../adapters/createCanvasDocumentHook';
import { createCanvasDocumentRuntime, type CanvasDocumentRuntime } from '../../../orchestration/createCanvasDocumentRuntime';
import { initializeCanvasDocument, readCanvasSnapshot, type CanvasCommitActor } from '../../canvasCommit';
import {
  CANVAS_CHANGED_CHANNEL,
  CANVAS_HISTORY_BUDGET_CHANNEL,
  CANVAS_PLUGIN_ID,
  CanvasCardIdSchema,
  createCanvasPlainTextDocument,
  type CanvasSnapshot,
} from '../../../../shared';
import {
  CANVAS_DIFF_SUMMARY_MAX_BYTES,
  projectCanvasDiffSnapshots,
} from '../index';

const openDatabases: Database.Database[] = [];
const temporaryDirectories: string[] = [];
const runtimes = new Set<CanvasDocumentRuntime>();
const publish = vi.fn<(event: RendererPluginPushEnvelope) => void>();

function seedCanvasWorkspace(db: Database.Database) {
  db.exec(`
    CREATE TABLE workspace_nodes (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      parent_id TEXT,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      last_opened_at INTEGER,
      access_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE semantic_tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      deleted_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE semantic_schema_changes (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      undo_json TEXT,
      undone_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      uri TEXT NOT NULL UNIQUE,
      media_type TEXT,
      size_bytes INTEGER,
      width_px INTEGER,
      height_px INTEGER,
      sha256 TEXT,
      storage_status TEXT NOT NULL,
      local_path TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE document_asset_links (
      document_node_id TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      usage_hint TEXT,
      PRIMARY KEY(document_node_id, asset_id)
    );
    CREATE TABLE workspace_node_text_snapshots (
      node_id TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      text TEXT NOT NULL,
      source_plugin_id TEXT,
      source_node_type TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS document_references (
      source_document_id TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      target_document_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      PRIMARY KEY(source_document_id, reference_id),
      FOREIGN KEY(source_document_id) REFERENCES workspace_nodes(id) ON DELETE CASCADE
    );
    INSERT INTO assets (id, uri, media_type, size_bytes, width_px, height_px, sha256, storage_status, local_path, created_at) VALUES
      ('asset-old', 'asset://old', 'image/png', 1024, 100, 100, 'sha-old', 'ready', NULL, 1000),
      ('asset-new', 'asset://new', 'image/png', 2048, 200, 200, 'sha-new', 'ready', NULL, 1000);
    INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at) VALUES
      ('canvas-1', 'proj-1', NULL, 'canvas', 'Architecture.canvas', 1000, 1000),
      ('doc-a', 'proj-1', NULL, 'markdown', 'SpecA.md', 1000, 1000),
      ('doc-b', 'proj-1', NULL, 'markdown', 'SpecB.md', 1000, 1000);
    INSERT INTO semantic_tags (id, name, deleted_at, created_at) VALUES
      ('tag-priority', 'Priority', NULL, 1000),
      ('tag-status', 'Ready', NULL, 1000);
  `);
  const migrationDb = adaptPluginMigrationDatabase(db);
  for (const migration of canvasPluginMigrations) {
    migration.up(migrationDb);
  }
  initializeCanvasDocument(db, 'canvas-1');
}

function createTestDatabase({ filename = ':memory:', initializeHistory = true } = {}) {
  const db = new Database(filename);
  openDatabases.push(db);
  db.pragma('foreign_keys = ON');
  // GitHub Canvas Regression（windows-2022）并发用例曾耗时 5081 ms。文件库先启用 WAL，
  // 避免建表、迁移和种子数据逐条创建回滚日志。只合并夹具写入，版本和并发事务仍各自提交。
  if (!db.memory) expect(db.pragma('journal_mode = WAL', { simple: true })).toBe('wal');
  db.transaction(seedCanvasWorkspace)(db);
  const runtime = createCanvasDocumentRuntime(db, createDocumentReferenceMarkdownRuntime(db));
  runtimes.add(runtime);
  if (initializeHistory) runtime.versions.initialize('canvas-1', 1000);
  const hook = createCanvasDocumentHook(() => runtime);
  const capability = createCanvasVersionDiffCapability(() => runtime);
  const context: PluginToolContext = {
    databaseService: { getDb: () => db },
    workspaceProjectId: 'proj-1',
  };
  return { db, runtime, hook, capability, context };
}

beforeEach(() => {
  const pluginIds = ['platform', CANVAS_PLUGIN_ID];
  publish.mockClear();
  installPluginHostTestRuntime({
    installedPluginIds: pluginIds,
    enabledPluginIds: pluginIds,
    rendererPush: { plugin: backendPlugin, publish },
  });
});

afterEach(() => {
  for (const runtime of runtimes) {
    runtime.dispose();
  }
  runtimes.clear();
  for (const db of openDatabases.splice(0)) {
    db.close();
  }
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
  resetPluginHostTestRuntime();
});

// 只有刻意破坏版本链的用例应在停用维护时报告一次损坏。其他阶段和额外错误照常输出。
function expectCorruptHistoryOnDispose(runtime: CanvasDocumentRuntime) {
  const report = vi.spyOn(Logger.prototype, 'error').mockImplementationOnce(() => {});
  try {
    runtime.dispose();
    runtimes.delete(runtime);
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      documentId: 'canvas-1',
      error: expect.any(DocumentHistoryError),
    });
    expect(report.mock.calls[0][1]).toMatchObject({ error: { code: 'version_corrupt' } });
  } finally {
    report.mockRestore();
  }
}

const authorActor: CanvasCommitActor = {
  source: { kind: 'agent', conversationId: 'conv-author', runId: 'run-secret-author' },
  viewId: 'view-author',
};

const moverActor: CanvasCommitActor = {
  source: { kind: 'agent', conversationId: 'conv-mover', runId: 'run-secret-mover' },
  viewId: 'view-mover',
};

describe('Canvas version diff capability (real SQLite)', () => {
  it('reads retained history and both snapshots while another WAL connection is writing', () => {
    const directory = mkdtempSync(join(tmpdir(), 'canvas-history-wal-'));
    temporaryDirectories.push(directory);
    const filename = join(directory, 'workspace.sqlite');
    const { db, runtime, capability, context } = createTestDatabase({ filename });
    db.pragma('busy_timeout = 50');
    runtime.editing.commit({
      request: { documentId: 'canvas-1', requestId: randomUUID(), operations: [
        { op: 'addText', content: createCanvasPlainTextDocument('Second version'), width: 200, height: 100 },
      ] },
      actor: authorActor, now: 2000,
    });
    for (const channel of [CANVAS_CHANGED_CHANNEL, CANVAS_HISTORY_BUDGET_CHANNEL]) {
      expect(publish).toHaveBeenCalledWith({
        pluginId: CANVAS_PLUGIN_ID,
        channel,
        payload: expect.objectContaining({ documentId: 'canvas-1' }),
      });
    }
    runtime.versions.checkpoint({ documentId: 'canvas-1', reason: 'close', now: 2100 });
    const writer = new Database(filename);
    openDatabases.push(writer);
    writer.transaction(() => {
      writer.prepare('UPDATE workspace_nodes SET updated_at = 3000 WHERE id = ?').run('canvas-1');
      expect(() => {
        const { versions } = capability.listRetained({ documentId: 'canvas-1', context });
        expect(versions).toHaveLength(2);
        const pair = capability.resolveAndReadDiffPair({
          documentId: 'canvas-1', from: { kind: 'previous_retained' }, to: { kind: 'current' }, mode: 'normalized', context,
        });
        expect(pair.beforeText).not.toContain('Second version');
        expect(pair.afterText).toContain('Second version');
        expect(runtime.history.list('canvas-1').map(item => item.versionId)).toEqual(versions.map(item => item.versionId));
        expect(runtime.history.preview('canvas-1', pair.from.versionId).elements).toHaveLength(0);
        expect(runtime.history.budget('canvas-1').usedBytes).toBeGreaterThan(0);
      }).not.toThrow();
    }).immediate();

    // 模拟另一连接在选版之后、重建第一份快照之前裁掉旧版；本次比较仍须读完整的原快照。
    const preview = runtime.versions.preview;
    vi.spyOn(runtime.versions, 'preview').mockImplementationOnce((id, versionId) => {
      writer.prepare('DELETE FROM canvas_versions WHERE node_id = ? AND version_id = ?').run(id, versionId);
      return preview(id, versionId);
    });
    const pair = capability.resolveAndReadDiffPair({
      documentId: 'canvas-1', from: { kind: 'previous_retained' }, to: { kind: 'current' }, mode: 'normalized', context,
    });
    expect(pair.afterText).toContain('Second version');
    expect(capability.listRetained({ documentId: 'canvas-1', context }).versions).toHaveLength(1);
    // 为精确控制并发时点，第二连接直接删行，没有执行正式裁剪的重链步骤。
    expectCorruptHistoryOnDispose(runtime);
  });

  it('keeps retained-only reads empty until an older canvas first opens document history', () => {
    const { runtime, capability, context } = createTestDatabase({ initializeHistory: false });
    const retained = () => capability.listRetained({ documentId: 'canvas-1', context }).versions;
    expect(retained()).toEqual([]);
    const first = runtime.history.list('canvas-1');
    expect(first).toHaveLength(1);
    expect(runtime.history.preview('canvas-1', first[0].versionId).sequence).toBe(0);
    expect(runtime.history.list('canvas-1')).toEqual(first);
    expect(retained()[0]?.versionId).toBe(first[0].versionId);
  });

  it('throws no_previous_version when only the initial version is retained', () => {
    const { hook, capability, context } = createTestDatabase();
    expect(hook.versionDiff).toBeDefined();
    const list = capability.listRetained({ documentId: 'canvas-1', context });
    expect(list.versions).toHaveLength(1);
    expect(list.versions[0]?.order).toBe(1);

    let thrown: unknown;
    try {
      capability.resolveAndReadDiffPair({
        documentId: 'canvas-1',
        from: { kind: 'previous_retained' },
        to: { kind: 'current' },
        mode: 'normalized',
        context,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DocumentVersionDiffError);
    if (thrown instanceof DocumentVersionDiffError) {
      expect(thrown.code).toBe('no_previous_version');
    }
  });

  it('covers all visible element fields, layout-only detection across checkpoints/live head, and actor redaction', () => {
    const { db, runtime, capability, context } = createTestDatabase();

    // Commit 1 (sequence 0 -> 1): seed text, image, document, section, and edge cards
    runtime.editing.commit({
      request: {
        documentId: 'canvas-1',
        requestId: randomUUID(),
        operations: [
          {
            op: 'addText',
            ref: '$t1',
            content: createCanvasPlainTextDocument('Initial architecture note'),
            width: 240,
            height: 120,
            color: 'white',
            tags: ['tag-priority'],
            status: 'tag-status',
          },
          {
            op: 'addImage',
            ref: '$img1',
            near: '$t1',
            side: 'right',
            width: 300,
            height: 200,
            data: { assetId: 'asset-old', caption: 'Diagram v1', alt: 'Diagram alt v1', crop: null },
          },
          {
            op: 'addDocument',
            ref: '$doc1',
            near: '$t1',
            side: 'bottom',
            width: 260,
            height: 160,
            data: { documentId: 'doc-a' },
          },
          {
            op: 'addSection',
            ref: '$sec1',
            width: 600,
            height: 400,
            members: ['$t1', '$img1'],
            title: 'Phase One',
          },
          {
            op: 'connect',
            from: '$t1',
            to: '$img1',
            label: 'initial-edge',
            direction: 'forward',
            lineStyle: 'curve',
            linePattern: 'solid',
          },
        ],
      },
      actor: authorActor,
      now: 2000,
    });
    // Seal sequence 1 as an explicit checkpoint so sequence 1 & future live head 2/3 co-exist.
    runtime.versions.checkpoint({ documentId: 'canvas-1', reason: 'close', now: 2050 });

    const snapAfterSeed = readCanvasSnapshot(db, 'canvas-1');
    const byType = (type: string) => {
      const el = snapAfterSeed.elements.find(item => item.type === type);
      if (!el) throw new Error(`Missing element type ${type}`);
      return el;
    };
    const t1 = byType('text');
    const img1 = byType('image');
    const doc1 = byType('document');
    const sec1 = byType('section');
    const edge1 = byType('edge');

    // Commit 2 (sequence 1 -> 2): change every visible semantic field class
    runtime.editing.commit({
      request: {
        documentId: 'canvas-1',
        requestId: randomUUID(),
        operations: [
          {
            op: 'update',
            id: t1.id,
            baseRevision: t1.revision,
            patch: {
              locked: true,
              color: 'cyan',
              data: {
                contentVersion: 1,
                content: createCanvasPlainTextDocument('Updated architecture note'),
                heightMode: 'fixed',
              },
            },
          },
          {
            op: 'update',
            id: img1.id,
            baseRevision: img1.revision,
            patch: {
              data: {
                assetId: 'asset-new',
                caption: 'Diagram v2',
                alt: 'Diagram alt v2',
                crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 },
              },
            },
          },
          {
            op: 'delete',
            id: doc1.id,
            baseRevision: doc1.revision,
          },
          {
            op: 'addDocument',
            near: t1.id,
            side: 'bottom',
            width: 260,
            height: 160,
            data: { documentId: 'doc-b' },
          },
          {
            op: 'update',
            id: sec1.id,
            baseRevision: sec1.revision,
            patch: { data: { title: 'Phase Two' } },
          },
          {
            op: 'update',
            id: edge1.id,
            baseRevision: edge1.revision,
            patch: {
              direction: 'both',
              lineStyle: 'straight',
              linePattern: 'dashed',
              label: 'updated-edge',
            },
          },
        ],
      },
      actor: authorActor,
      now: 3000,
    });
    runtime.versions.checkpoint({ documentId: 'canvas-1', reason: 'close', now: 3050 });

    const snapBeforeMove = readCanvasSnapshot(db, 'canvas-1');
    const movedTarget = snapBeforeMove.elements.find(el => el.id === img1.id);
    if (!movedTarget || movedTarget.type !== 'image') throw new Error('Expected image card');

    // Commit 3 (sequence 2 -> 3, live head without checkpoint): pure layout resize/reorder by another agent session
    runtime.editing.commit({
      request: {
        documentId: 'canvas-1',
        requestId: randomUUID(),
        operations: [
          {
            op: 'update',
            id: movedTarget.id,
            baseRevision: movedTarget.revision,
            patch: {
              width: 360,
              height: 180,
              order: generateKeyBetween(movedTarget.order, null),
            },
          },
        ],
      },
      actor: moverActor,
      now: 4000,
    });

    const retained = capability.listRetained({ documentId: 'canvas-1', context });
    expect(retained.versions.map(v => v.order)).toEqual([4, 3, 2, 1]);
    expect(retained.versions[0]?.isCurrent).toBe(true);

    // Compare checkpoint order 2 (seq 1) -> checkpoint order 3 (seq 2): all semantic fields changed
    const semanticDiff = capability.resolveAndReadDiffPair({
      documentId: 'canvas-1',
      from: { kind: 'order', order: 2 },
      to: { kind: 'order', order: 3 },
      mode: 'normalized',
      context,
      viewer: { conversationId: 'conv-author' },
    });
    expect(semanticDiff.from.order).toBe(2);
    expect(semanticDiff.to.order).toBe(3);
    expect(semanticDiff.beforeText).toContain('asset-old');
    expect(semanticDiff.afterText).toContain('asset-new');
    expect(semanticDiff.afterText).toContain('0.2');
    expect(semanticDiff.beforeText).toContain('workspace:/SpecA.md');
    expect(semanticDiff.afterText).toContain('workspace:/SpecB.md');
    expect(semanticDiff.beforeText).toContain('Phase One');
    expect(semanticDiff.afterText).toContain('Phase Two');
    expect(semanticDiff.afterText).toContain('"locked": true');
    expect(semanticDiff.afterText).toContain('"linePattern": "dashed"');
    expect(semanticDiff.afterText).toContain('"Priority"');
    const semanticSummary = DocumentDiffDomainSummarySchema.parse(semanticDiff.domainSummary);
    expect(semanticSummary.payload).toMatchObject({
      added: 1,
      removed: 1,
      contentChanged: 4,
      layoutOnlyMoved: 0,
    });

    // Compare checkpoint order 3 (seq 2) -> live head order 4 (seq 3): layout-only move
    const moveNormalized = capability.resolveAndReadDiffPair({
      documentId: 'canvas-1',
      from: { kind: 'order', order: 3 },
      to: { kind: 'order', order: 4 },
      mode: 'normalized',
      context,
      viewer: { conversationId: 'conv-other' },
    });
    expect(moveNormalized.beforeText).toBe(moveNormalized.afterText);
    const moveSummary = DocumentDiffDomainSummarySchema.parse(moveNormalized.domainSummary);
    expect(moveSummary.payload).toMatchObject({
      added: 0,
      removed: 0,
      contentChanged: 0,
      layoutOnlyMoved: 2,
    });

    // Raw mode across order 3 -> 4 reveals geometry + order + redacted actor without raw IDs
    const moveRawAsMover = capability.resolveAndReadDiffPair({
      documentId: 'canvas-1',
      from: { kind: 'order', order: 3 },
      to: { kind: 'order', order: 4 },
      mode: 'raw',
      context,
      viewer: { conversationId: 'conv-mover' },
    });
    expect(moveRawAsMover.beforeText).not.toBe(moveRawAsMover.afterText);
    expect(moveRawAsMover.afterText).toContain('"currentConversation": true');

    const moveRawAsOther = capability.resolveAndReadDiffPair({
      documentId: 'canvas-1',
      from: { kind: 'order', order: 3 },
      to: { kind: 'order', order: 4 },
      mode: 'raw',
      context,
      viewer: { conversationId: 'conv-other' },
    });
    expect(moveRawAsOther.afterText).toContain('"currentConversation": false');

    for (const payload of [semanticDiff, moveNormalized, moveRawAsMover, moveRawAsOther]) {
      const combined = JSON.stringify(payload);
      expect(combined).not.toContain('conv-author');
      expect(combined).not.toContain('run-secret-author');
      expect(combined).not.toContain('conv-mover');
      expect(combined).not.toContain('run-secret-mover');
    }
  });

  it('maps missing and corrupted versions to DocumentVersionDiffError codes and caps domainSummary size', () => {
    const { db, runtime, capability, context } = createTestDatabase();
    runtime.editing.commit({
      request: {
        documentId: 'canvas-1',
        requestId: randomUUID(),
        operations: [
          {
            op: 'addText',
            content: createCanvasPlainTextDocument('Version two'),
            width: 200,
            height: 100,
          },
        ],
      },
      actor: authorActor,
      now: 2000,
    });
    runtime.versions.checkpoint({ documentId: 'canvas-1', reason: 'close', now: 2100 });

    let notFoundError: unknown;
    try {
      capability.resolveAndReadDiffPair({
        documentId: 'canvas-1',
        from: { kind: 'order', order: 99 },
        to: { kind: 'current' },
        mode: 'normalized',
        context,
      });
    } catch (error) {
      notFoundError = error;
    }
    expect(notFoundError).toBeInstanceOf(DocumentVersionDiffError);
    if (notFoundError instanceof DocumentVersionDiffError) {
      expect(notFoundError.code).toBe('version_not_found');
    }

    // Corrupt stored snapshot blob so reverse reconstruction fails with version_corrupt.
    db.prepare('UPDATE canvas_versions SET anchor_blob = ?, reverse_blob = ? WHERE node_id = ?').run(
      Buffer.from('not-valid-lz4-or-json'),
      Buffer.from('corrupt'),
      'canvas-1'
    );
    let corruptError: unknown;
    try {
      capability.resolveAndReadDiffPair({
        documentId: 'canvas-1',
        from: { kind: 'order', order: 1 },
        to: { kind: 'current' },
        mode: 'normalized',
        context,
      });
    } catch (error) {
      corruptError = error;
    }
    expect(corruptError).toBeInstanceOf(DocumentVersionDiffError);
    if (corruptError instanceof DocumentVersionDiffError) {
      expect(corruptError.code).toBe('version_corrupt');
    }
    expectCorruptHistoryOnDispose(runtime);

    // Domain summary byte bound guard with hundreds of changed cards.
    const emptySnapshot: CanvasSnapshot = { schemaVersion: 1, documentId: 'canvas-large', sequence: 0, elements: [] };
    const manyElements: CanvasSnapshot['elements'] = Array.from({ length: 900 }, (_, idx) => ({
      schemaVersion: 1,
      revision: 1,
      order: `a${idx}`,
      locked: false,
      color: 'white',
      createdBy: { kind: 'user', conversationId: null, runId: null },
      updatedBy: { kind: 'user', conversationId: null, runId: null },
      createdAt: 1000,
      updatedAt: 1000,
      id: CanvasCardIdSchema.parse(`c${idx + 1}`),
      type: 'text',
      x: idx * 10,
      y: 0,
      width: 200,
      height: 100,
      parentId: null,
      data: {
        contentVersion: 1,
        content: createCanvasPlainTextDocument(`Card item ${idx + 1} with extended descriptive title for byte cap testing`),
        heightMode: 'auto',
      },
    }));
    const largeSnapshot: CanvasSnapshot = {
      schemaVersion: 1,
      documentId: 'canvas-large',
      sequence: 1,
      elements: manyElements,
    };
    const emptyContext = {
      name: 'Large.canvas',
      documentPaths: new Map<string, string>(),
      documentTitles: new Map<string, string>(),
      tags: new Map(),
    };
    const projected = projectCanvasDiffSnapshots({
      fromSnapshot: emptySnapshot,
      toSnapshot: largeSnapshot,
      fromContext: emptyContext,
      toContext: emptyContext,
      mode: 'normalized',
    });
    const parsedSummary = DocumentDiffDomainSummarySchema.parse(projected.domainSummary);
    expect(parsedSummary.truncated).toBe(true);
    expect(parsedSummary.omittedItemCount).toBeGreaterThan(0);
    expect(new TextEncoder().encode(JSON.stringify(parsedSummary)).byteLength).toBeLessThanOrEqual(
      CANVAS_DIFF_SUMMARY_MAX_BYTES
    );
  });
});
