import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckSpec } from '@plugin/slides/shared';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { PresentationRepository } from '../../persistence/repositories/PresentationRepository';
import { PRESENTATION_DOCUMENT_SCHEMAS } from '../../persistence/schemas/presentation.schema';
import { PRESENTATION_IMAGE_BINDING_SCHEMAS } from '../../persistence/schemas/presentationImageBinding.schema';
import { PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS } from '../../persistence/schemas/presentationSvgGraphicBinding.schema';
import { PRESENTATION_HISTORY_SCHEMAS } from './definitions/presentationHistorySchema';
import { PresentationHistoryRepository } from './infrastructure/PresentationHistoryRepository';
import { PresentationRevisionScope } from './orchestration/PresentationRevisionScope';
import { PresentationHistoryRuntime } from './orchestration/PresentationHistoryRuntime';
import { PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS } from './definitions/presentationHistoryMaintenance';

describe('Slides history retention transactions', () => {
  let db: Database.Database;
  let history: PresentationHistoryRepository;
  let documents: PresentationRepository;
  let scope: PresentationRevisionScope;
  let runtime: PresentationHistoryRuntime;
  const release = vi.fn<(documentId: string, assets: readonly string[]) => void>();
  const deck: DeckSpec = { title: 'History', slides: [], layout: '16x9' };
  const compile = vi.fn(async () => deck);
  const sources = new Map<number, string>();

  beforeEach(async () => {
    release.mockReset(); compile.mockReset().mockResolvedValue(deck); sources.clear();
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const sql of [...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
      ...PRESENTATION_DOCUMENT_SCHEMAS, ...PRESENTATION_IMAGE_BINDING_SCHEMAS,
      ...PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS, ...PRESENTATION_HISTORY_SCHEMAS]) db.exec(sql);
    db.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('p', 'Test', 1, 1);
    db.prepare(`INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at)
      VALUES ('doc','p','presentation','History',1,1)`).run();
    scope = new PresentationRevisionScope(); history = new PresentationHistoryRepository(db);
    documents = new PresentationRepository(db, {
      publishDocumentUpdated: () => undefined,
      recordRevisionContext: (doc, id) => history.recordContext(id, scope.readSourceTheme(), scope.read(doc)),
    });
    runtime = new PresentationHistoryRuntime({ history, documents, scope,
      compile,
      render: async (documentId, version) => ({ presentationId: documentId, title: 'History', version: version.order,
        sourceKind: 'generated', slideSize: { width: 13.333333, height: 7.5, unit: 'in' }, slides: [],
        capabilities: { hasSemanticRender: true, hasReferencePreview: false, hasHitTest: true, hasSelection: true } }),
      assemble: async () => Buffer.from('pptx'), release, reportFailure: () => undefined,
    });
    for (let i = 1; i <= 20; i++) await append(i);
  });
  afterEach(async () => {
    await runtime.dispose();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    db.close();
  });

  async function append(i: number, assetId = `image-${i}`): Promise<void> {
    await scope.run('doc', async () => {
      scope.record('doc', { assetId, kind: 'image' });
      db.prepare('INSERT OR IGNORE INTO presentation_image_bindings VALUES (?,?,?,?)').run('doc', `source-${assetId}`, assetId, Date.now());
      const source = `// ${'stable source '.repeat(80)}\ncompose({ title: "${i}", slides: [] });`;
      sources.set(i, source);
      const current = await documents.getPresentation('doc');
      const options = { pptxBuffer: Buffer.from(`pptx-${i}`), deckSource: source, origin: 'codegen' as const };
      if (!current) await documents.createPresentation('doc', deck, options);
      else await documents.commitPresentation('doc', deck, { ...options, baseRevisionId: current.currentRevisionId, baseRevision: current.currentRevision });
    });
  }
  const bindings = () => db.prepare<[], { asset_id: string }>('SELECT asset_id FROM presentation_image_bindings ORDER BY asset_id').all().map(row => row.asset_id);

  it('恢复与记账同一事务，只登记真正提交的两个版本', async () => {
    const before = history.list('doc');
    const request = { documentId: 'doc', versionId: before[1].versionId, expectedCurrentVersionId: before[0].versionId };
    const record = vi.fn().mockImplementationOnce(() => { throw new Error('ledger unavailable'); });
    await expect(runtime.restore(request, record)).rejects.toThrow('ledger unavailable');
    expect(history.list('doc')).toEqual(before);
    record.mockClear();
    const after = await runtime.restore(request, record);
    await expect(runtime.restore(request, record)).rejects.toMatchObject({ code: 'version_conflict' });
    expect(record.mock.calls).toEqual([[{ documentId: 'doc', documentType: 'presentation', action: 'update',
      beforeRef: before[0].versionId, afterRef: after.versionId }]]);
  });

  it('提交回执先返回；静默后合并维护连续提交，停用取消尚未开始的维护', async () => {
    vi.useFakeTimers();
    const compact = vi.spyOn(history, 'compact');
    try {
      const receipt = await scope.run('doc', async () => { runtime.requestMaintenance('doc'); return 'committed'; });
      expect(receipt).toBe('committed');
      expect(compact).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS / 2);
      runtime.requestMaintenance('doc');
      await vi.advanceTimersByTimeAsync(PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS / 2);
      expect(compact).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS / 2);
      expect(compact).toHaveBeenCalledTimes(1);
      expect(history.list('doc')[0]?.order).toBe(20);
      runtime.requestMaintenance('doc');
      await runtime.dispose();
      runtime.requestMaintenance('doc');
      await vi.advanceTimersByTimeAsync(PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS);
      expect(compact).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('停用等待已经持锁的历史维护完成，再允许资源关闭', async () => {
    vi.useFakeTimers();
    let release!: (value: DeckSpec) => void;
    const compiling = new Promise<DeckSpec>(resolve => { release = resolve; });
    db.prepare('DELETE FROM presentation_revision_contexts').run();
    compile.mockReturnValueOnce(compiling);
    try {
      runtime.requestMaintenance('doc');
      await vi.advanceTimersByTimeAsync(PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS);
      expect(compile).toHaveBeenCalledTimes(1);
      let stopped = false;
      const stopping = runtime.dispose().then(() => { stopped = true; });
      await Promise.resolve();
      expect(stopped).toBe(false);
      release(deck);
      await stopping;
      expect(stopped).toBe(true);
    } finally { release(deck); vi.useRealTimers(); }
  });

  it('全链校验、稀疏重链、资产解绑后，所有保留版本仍可重放和继续提交', async () => {
    await runtime.compact('doc');
    const retained = history.list('doc');
    expect(retained.length).toBeLessThan(20);
    expect(retained.map(row => row.order)).toEqual(expect.arrayContaining([1, 16, 17, 18, 19, 20]));
    for (const version of retained) expect(await documents.getRevisionSource('doc', version.order)).toBe(sources.get(version.order));
    expect(bindings().sort()).toEqual(retained.map(row => `image-${row.order}`).sort());
    expect(release).toHaveBeenCalledWith('doc', expect.arrayContaining(['image-2']));
    await append(21);
    expect(history.list('doc')[0].order).toBe(21);
    expect(await documents.getRevisionSource('doc', 21)).toBe(sources.get(21));
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('失败草稿的 base 和尚未形成成功引用的图片不被清理', async () => {
    const base = history.list('doc').find(row => row.order === 2);
    if (!base) throw new Error('fixture missing base');
    db.prepare(`INSERT INTO presentation_drafts(node_id,deck_source,source_hash,base_revision_id,base_revision,created_at,updated_at)
      VALUES ('doc','broken source','draft',?,2,1,1)`).run(base.versionId);
    db.prepare('INSERT INTO presentation_image_bindings VALUES (?,?,?,?)').run('doc', 'draft-image', 'draft-only', 1);
    await runtime.compact('doc');
    expect(history.list('doc').some(row => row.order === 2)).toBe(true);
    expect(bindings()).toContain('draft-only');
    expect(release).not.toHaveBeenCalled();
    await append(21);
    await runtime.compact('doc');
    expect(bindings()).not.toContain('draft-only');
  });

  it('释放失败保留重试记录，重新引用后撤销过期计划，不误删 binding', async () => {
    release.mockImplementationOnce(() => { throw new Error('Host unavailable'); });
    await expect(runtime.compact('doc')).rejects.toThrow('Host unavailable');
    expect(db.prepare('SELECT 1 FROM presentation_asset_releases LIMIT 1').get()).toBeDefined();
    await append(21, 'image-2');
    await runtime.compact('doc');
    expect(bindings()).toContain('image-2');
    expect(release.mock.calls[1][1]).not.toContain('image-2');
    expect(db.prepare('SELECT 1 FROM presentation_asset_releases LIMIT 1').get()).toBeUndefined();
  });

  it('中间源码损坏则整次压缩拒绝，历史及资产不变', async () => {
    const before = history.list('doc');
    const assets = bindings();
    db.prepare('UPDATE presentation_revisions SET source_hash = ? WHERE revision = 8').run('corrupt');
    await expect(runtime.compact('doc')).rejects.toThrow();
    expect(history.list('doc')).toEqual(before);
    expect(bindings()).toEqual(assets);
    expect(release).not.toHaveBeenCalled();
    const bad = before.find(row => row.order === 8);
    if (!bad) throw new Error('fixture missing revision');
    await expect(runtime.preview('doc', bad.versionId)).rejects.toMatchObject({ code: 'version_corrupt' });
  });

  it('旧版本上下文回填失败保留全部原历史，不从新主题猜测后清理', async () => {
    db.prepare('DELETE FROM presentation_revision_contexts').run();
    const before = history.list('doc');
    compile.mockRejectedValueOnce(new Error('Missing historical theme'));
    await expect(runtime.compact('doc')).rejects.toThrow('Missing historical theme');
    expect(history.list('doc')).toEqual(before);
    expect(bindings()).toHaveLength(20);
    expect(release).not.toHaveBeenCalled();
  });

  it('恢复编译之后发生另一笔提交，事务校验拒绝覆盖并保留新内容', async () => {
    const versions = history.list('doc');
    const commit = documents.commitPresentation.bind(documents);
    vi.spyOn(documents, 'commitPresentation').mockImplementationOnce(async (id, spec, options) => {
      await commit(id, spec, { ...options, deckSource: 'external edit', origin: 'codegen' });
      return commit(id, spec, options);
    });
    await expect(runtime.restore({ documentId: 'doc', versionId: versions[versions.length - 1].versionId,
      expectedCurrentVersionId: versions[0].versionId })).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await documents.getPresentation('doc'))?.deckSource).toBe('external edit');
    expect(history.list('doc')[0].order).toBe(21);
  });

  it('时间经过两天不改变保留点；新提交清理旧目标后拒绝过期恢复，不覆盖新文稿', async () => {
    db.prepare('UPDATE presentation_revisions SET created_at = 1000').run();
    await runtime.compact('doc');
    const before = history.list('doc');
    const target = before.find(row => row.order === 18)!;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000 + 2 * 86400_000);
    try {
      await runtime.preview('doc', target.versionId);
      await runtime.compact('doc');
      expect(history.list('doc')).toEqual(before);
      for (let i = 21; i <= 30; i++) await append(i);
      await runtime.compact('doc');
      expect(history.list('doc').some(row => row.versionId === target.versionId)).toBe(false);
      await expect(runtime.preview('doc', target.versionId)).rejects.toMatchObject({ code: 'version_not_found' });
      await expect(runtime.restore({ documentId: 'doc', versionId: target.versionId,
        expectedCurrentVersionId: before[0].versionId })).rejects.toMatchObject({ code: 'version_conflict' });
      await expect(runtime.restore({ documentId: 'doc', versionId: target.versionId,
        expectedCurrentVersionId: history.list('doc')[0].versionId })).rejects.toMatchObject({ code: 'version_not_found' });
      expect((await documents.getPresentation('doc'))?.deckSource).toBe(sources.get(30));
    } finally { clock.mockRestore(); }
  });

  it('恢复旧版本后仍能恢复到刚才的成功版本，两次恢复都创建新身份', async () => {
    const before = history.list('doc');
    const restored = await runtime.restore({ documentId: 'doc', versionId: before.at(-1)!.versionId,
      expectedCurrentVersionId: before[0].versionId });
    await runtime.compact('doc');
    expect((await documents.getPresentation('doc'))?.deckSource).toBe(sources.get(1));
    expect(history.list('doc').some(row => row.versionId === before[0].versionId)).toBe(true);
    const returned = await runtime.restore({ documentId: 'doc', versionId: before[0].versionId,
      expectedCurrentVersionId: restored.versionId });
    expect(returned.order).toBe(22);
    expect(returned.versionId).not.toBe(before[0].versionId);
    expect((await documents.getPresentation('doc'))?.deckSource).toBe(sources.get(20));
  });

  it('恢复时间与来源时间分开保存；来源被清理后标注不丢失，普通修改不继承来源', async () => {
    db.prepare('UPDATE presentation_revisions SET created_at = 1000').run();
    const before = history.list('doc');
    const target = before.find(row => row.order === 18)!;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(2000);
    try {
      const restored = await runtime.restore({ documentId: 'doc', versionId: target.versionId,
        expectedCurrentVersionId: before[0].versionId });
      const restoredFrom = { versionId: target.versionId, createdAt: 1000 };
      expect(restored).toMatchObject({ createdAt: 2000, isCurrent: true, restoredFrom });
      expect((await documents.getPresentation('doc'))?.deckSource).toBe(sources.get(18));
      expect(db.prepare('SELECT text FROM workspace_node_text_snapshots WHERE node_id = ?').get('doc'))
        .toEqual({ text: sources.get(18) });
      for (let i = 22; i <= 24; i++) await append(i);
      await runtime.compact('doc');
      const after = history.list('doc');
      expect(after.some(row => row.versionId === target.versionId)).toBe(false);
      expect(after.find(row => row.versionId === restored.versionId)?.restoredFrom).toEqual(restoredFrom);
      expect(after[0].restoredFrom).toBeUndefined();
      expect(db.pragma('foreign_key_check')).toEqual([]);
    } finally { clock.mockRestore(); }
  });

  it('每一版记下改了哪几页，并在同一事务里把版本身份登记给入口', async () => {
    db.prepare(`INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at)
      VALUES ('pages','p','presentation','Pages',1,1)`).run();
    const page = (title: string): DeckSpec['slides'][number] => ({
      slideNumber: 0,
      spec: { type: 'structured', elements: [{ type: 'title', content: title, position: { x: 0.5, y: 0.5, w: 9, h: 1 } }] },
    });
    const deckOf = (...titles: string[]): DeckSpec => ({
      title: 'Pages', layout: '16x9',
      slides: titles.map((title, index) => ({ ...page(title), slideNumber: index + 1 })),
    });
    const record = vi.fn();
    const options = { pptxBuffer: Buffer.from('pptx'), deckSource: 'compose({ title: "Pages", slides: [] });', origin: 'codegen' as const, recordDocumentChange: record };
    // 提交须在构建作用域里（与真实写入同一条路）。
    await scope.run('pages', () => documents.createPresentation('pages', deckOf('封面', '背景', '结论'), options));
    const commit = (deckSpec: DeckSpec) => scope.run('pages', async () => {
      const current = await documents.getPresentation('pages');
      if (!current) throw new Error('Expected the presentation');
      return documents.commitPresentation('pages', deckSpec, {
        ...options, baseRevisionId: current.currentRevisionId, baseRevision: current.currentRevision,
      });
    });
    // 插入第 2 页、改写结论页；再删掉背景页；最后只改标题。
    await commit(deckOf('封面', '市场', '背景', '结论（修订）'));
    await commit(deckOf('封面', '市场', '结论（修订）'));
    await commit({ ...deckOf('封面', '市场', '结论（修订）'), title: 'Renamed' });

    const rows = history.list('pages');
    expect(rows.map(row => row.change)).toEqual([
      { kind: 'document' },
      { kind: 'pages', changed: [], added: [], removedCount: 1 },
      { kind: 'pages', changed: [4], added: [2], removedCount: 0 },
      { kind: 'created', pageCount: 3 },
    ]);
    // 新建记 create、之后每次提交记 update；版本引用就是历史列表里的版本身份，Host 据此对上“谁改的”。
    expect(record.mock.calls.map(([change]) => [change.action, change.afterRef])).toEqual(
      [...rows].reverse().map((row, index) => [index === 0 ? 'create' : 'update', row.versionId]),
    );
  });
});
