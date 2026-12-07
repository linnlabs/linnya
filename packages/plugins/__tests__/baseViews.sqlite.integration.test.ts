import { expect, it } from 'vitest';
import { baseProject } from './fixtures/baseProject';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { readSmallTable } from '../base/src/backend/features/baseDocument/preview';
import { readWorkspaceNodeTextSnapshot } from 'src/features/workspace/infrastructure/sqlite/node-text-snapshot/nodeTextSnapshot.service';

it('persists independent view layouts and reads a bounded, filtered reference without granting text writes', async () => {
  const p = await baseProject();
  try {
    const { db, projectId, tableId, records } = p;
    const edit = (revision: number, change: Parameters<typeof editLayout>[4]) =>
      editLayout(db, projectId, tableId, revision, change);
    const view = {
      id: 'review',
      name: '待核实',
      type: 'grid',
      visibleColumns: [{ columnId: 'price' }],
      filter: { match: 'all', conditions: [] },
      order: { hasSort: false, sorts: [] },
      rowHeight: 36,
      group: null,
    } as const;
    edit(1, {
      kind: 'add',
      view: {
        ...view,
        visibleColumns: [...view.visibleColumns],
        filter: { match: 'all', conditions: [] },
        order: { hasSort: false, sorts: [] },
      },
    });
    const patch = {
      name: '复核报价',
      visibleColumns: [{ columnId: 'vendor', width: 280 }, { columnId: 'price' }],
      filter: { match: 'all', conditions: [{ field: 'stage', op: 'eq', value: 'open' }] },
      order: { hasSort: true, sorts: [{ columnId: 'price', direction: 'desc' }] },
      group: { columnId: 'stage' },
      rowHeight: 56,
    } satisfies Extract<Parameters<typeof editLayout>[4], { kind: 'update' }>['patch'];
    edit(2, { kind: 'update', id: 'review', patch });
    expect(() => edit(2, { kind: 'remove', id: 'review' })).toThrow('版本冲突');
    expect(() =>
      edit(3, { kind: 'update', id: 'review', patch: { visibleColumns: [{ columnId: 'gone' }] } })
    ).toThrow('未绑定');
    expect(readLayout(db, tableId).views[0]).toMatchObject(patch);
    expect(readWorkspaceNodeTextSnapshot(db, tableId)?.text).toContain('复核报价');
    expect(
      records.writeBatch(
        Array.from({ length: 12 }, (_, i) => ({
          kind: 'create',
          expectedRevision: 0,
          containerId: tableId,
          positionKey: String(i),
          cells: {
            vendor: { value: `供应商${i}` },
            price: { value: i },
            stage: { value: i === 11 ? null : 'open' },
          },
        }))
      ).kind
    ).toBe('written');
    const small = readSmallTable(db, tableId, p.open, 'review');
    expect(small.total).toBe(11);
    expect(small.rows).toEqual(
      Array.from({ length: 8 }, (_, i) => [`供应商${10 - i}`, String(10 - i)])
    );
    const hook = p.plugin.documentTypeHooks?.[0];
    if (!hook?.preview || !hook.readVfsContent || !hook.writeDocument)
      throw new Error('缺少投影入口');
    const input = { documentId: tableId, context: p.context, widthPx: 320, pixelRatio: 1 };
    const preview = await hook.preview.render(input);
    expect(preview.revisionKey).toBe(await hook.preview.getRevision(input));
    expect(preview.detail).toMatchObject({
      format: 'text',
      text: expect.stringContaining('前 8 条，共 11 条'),
    });
    expect(
      hook.readVfsContent({ db, nodeId: tableId, nodeName: '报价', nodePath: '报价.base' })
        ?.metadata
    ).toEqual({ readOnlyProjection: true });
    expect(() =>
      hook.writeDocument?.({
        context: p.context,
        projectId,
        documentId: tableId,
        documentName: '报价',
        content: '覆盖',
      })
    ).toThrow('只读');
    edit(3, { kind: 'remove', id: 'review' });
    expect(readLayout(db, tableId).views).toEqual([]);
    expect(records.count({ containerId: tableId }).total).toBe(12);
  } finally {
    p.close();
  }
});
