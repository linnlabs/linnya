import Database from 'better-sqlite3';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { describe, expect, it } from 'vitest';
import { canvasPluginMigrations } from '../../../persistence/migrations';
import { initializeCanvasDocument, readCanvasSnapshot } from '../../canvasCommit';
import { createCanvasHistoryRuntime } from '../../../orchestration/history/createCanvasHistoryRuntime';
import { createCanvasPlainTextDocument, type CanvasElement } from '../../../../shared';

function fixture() {
  const database = new Database(':memory:');
  database.pragma('foreign_keys = ON');
  database.exec('CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY)');
  for (const migration of canvasPluginMigrations) migration.up(adaptPluginMigrationDatabase(database));
  database.prepare('INSERT INTO workspace_nodes VALUES (?)').run('doc');
  initializeCanvasDocument(database, 'doc');
  const history = createCanvasHistoryRuntime({ database });
  let next = 0;
  const user = { source: { kind: 'user' as const, conversationId: null, runId: null }, viewId: 'view' };
  const commit = (operations: unknown[], viewId = 'view') =>
    history.commit({
      request: { documentId: 'doc', requestId: String(next++), operations },
      actor: { ...user, viewId },
      now: next,
    });
  const undo = (direction: 'undo' | 'redo' = 'undo') =>
    history.undo({ documentId: 'doc', viewId: 'view', requestId: String(next++), direction }, next);
  return {
    database,
    commit,
    undo,
    get elements() {
      return readCanvasSnapshot(database, 'doc').elements;
    },
  };
}
const text = (label: string, x: number, y: number) => ({
  op: 'addText',
  content: createCanvasPlainTextDocument(label),
  x,
  y,
  width: 240,
  height: 120,
});
const byId = (elements: readonly CanvasElement[], id: string) =>
  elements.find(element => element.id === id);
const edgesOf = (elements: readonly CanvasElement[]) =>
  elements
    .filter(element => element.type === 'edge')
    .map(edge => (edge.type === 'edge' ? [edge.id, edge.from, edge.to] : []));

describe('Canvas text card saved as a document', () => {
  it('keeps id, place, section, tags, status and edges; undo restores the text card and redo converts again', () => {
    const f = fixture();
    f.commit([
      { op: 'addSection', ref: '$s', title: '结论', x: -40, y: -40, width: 1200, height: 400 },
      { ...text('供应商 A', 0, 0), ref: '$a', parentId: '$s' },
      { ...text('供应商 B', 0, 200), ref: '$b', parentId: '$s' },
      { ...text('访谈结论：选 B 家', 400, 100), ref: '$t', parentId: '$s', tags: ['tag-1'], status: 'tag-2' },
      { ...text('下一步：发合同', 800, 100), ref: '$n', parentId: '$s' },
      { op: 'connect', from: '$a', to: '$t' },
      { op: 'connect', from: '$b', to: '$t' },
      { op: 'connect', from: '$t', to: '$n' },
    ]);
    const before = byId(f.elements, 'c4');
    if (!before || before.type === 'edge') throw new Error('Expected c4 card');
    const edges = edgesOf(f.elements);
    expect(before).toMatchObject({ type: 'text', parentId: 'c1' });

    const result = f.commit([
      { op: 'convertToDocument', id: 'c4', baseRevision: before?.revision ?? 0, documentId: 'note-1' },
    ]);
    expect(result.results[0]).toMatchObject({ status: 'applied', id: 'c4' });
    const converted = byId(f.elements, 'c4');
    expect(converted).toMatchObject({
      type: 'document',
      data: { documentId: 'note-1' },
      x: before?.x,
      y: before?.y,
      width: before?.width,
      height: before?.height,
      parentId: 'c1',
      tags: ['tag-1'],
      status: 'tag-2',
    });
    // 两条入边一条出边原样挂在同一编号上。
    expect(edgesOf(f.elements)).toEqual(edges);

    // 撤销只复原卡片：类型与原正文一起回来，连线不动（文档本身由宿主保留，不在画布里）。
    f.undo();
    expect(byId(f.elements, 'c4')).toMatchObject({
      type: 'text',
      data: before?.type === 'text' ? before.data : {},
      parentId: 'c1',
      tags: ['tag-1'],
    });
    expect(edgesOf(f.elements)).toEqual(edges);
    f.undo('redo');
    expect(byId(f.elements, 'c4')).toMatchObject({ type: 'document', data: { documentId: 'note-1' } });
    f.database.close();
  });

  it('refuses a stale, locked or non-text card and changes nothing', () => {
    const f = fixture();
    f.commit([text('A', 0, 0), text('B', 400, 0), { op: 'addSection', title: '', x: 0, y: 400, width: 300, height: 200 }]);
    const a = byId(f.elements, 'c1');
    // 打开面板之后另一个视图改了正文：按旧正文生成的标题与文档都作废，不能接着转。
    f.commit(
      [{ op: 'update', id: 'c1', baseRevision: a?.revision ?? 0, patch: { data: { contentVersion: 1, heightMode: 'auto', content: createCanvasPlainTextDocument('A2') } } }],
      'other'
    );
    const stale = f.commit([{ op: 'convertToDocument', id: 'c1', baseRevision: a?.revision ?? 0, documentId: 'x' }]);
    expect(stale.results[0]).toMatchObject({ status: 'skipped', reason: 'stale_field' });

    const b = byId(f.elements, 'c2');
    f.commit([{ op: 'update', id: 'c2', baseRevision: b?.revision ?? 0, patch: { locked: true } }]);
    const locked = byId(f.elements, 'c2');
    const lockedResult = f.commit([{ op: 'convertToDocument', id: 'c2', baseRevision: locked?.revision ?? 0, documentId: 'x' }]);
    expect(lockedResult.results[0]).toMatchObject({ status: 'skipped', reason: 'element_locked' });

    const section = byId(f.elements, 'c3');
    const sectionResult = f.commit([{ op: 'convertToDocument', id: 'c3', baseRevision: section?.revision ?? 0, documentId: 'x' }]);
    expect(sectionResult.results[0]).toMatchObject({ status: 'skipped', reason: 'element_type_mismatch' });
    expect(f.elements.filter(element => element.type === 'document')).toEqual([]);
    f.database.close();
  });
});
