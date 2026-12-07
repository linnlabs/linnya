import { adaptDocumentTypeBackendDatabase } from 'src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import type { ViewChange } from '../base/src/backend/features/baseDocument/layout';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import {
  createSqliteRecordCollection,
  createSqliteSemanticLayer,
} from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { baseWorkspace } from './fixtures/baseProject';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';
function ok<T>(receipt: BaseCommandReceipt<T>) {
  assert(receipt.ok, JSON.stringify(receipt));
  return receipt.result;
}
async function arrange() {
  const w = await baseWorkspace();
  const { db, projectId, tableId: containerId } = w;
  const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
  const layer = createSqliteSemanticLayer(db, documents);
  const tagId = layer.defineTag({ name: '报价' }).id;
  const records = createSqliteRecordCollection(db, projectId, {
    documents,
    acceptsRecords: nodeType => nodeType === 'base',
  });
  const layout = () => readLayout(db, containerId);
  const apply = (command: BaseColumnMutation) => changeColumn(db, projectId, command);
  const target = () => ({ containerId, tagId, expectedLayoutRevision: layout().revision });
  return {
    ...w,
    tagId,
    layer,
    records,
    layout,
    apply,
    target,
    containerId,
    fields: createSemanticFieldPort(db, projectId, tagId),
  };
}
it('previews workspace values, rejects a stale confirmation and undoes a real conversion without losing later edits', async () => {
  const p = await arrange();
  try {
    const { columnId } = ok(
      p.apply({ ...p.target(), kind: 'create', name: '报价', type: 'text', viewId: null })
    );
    const row = () => {
      const record = p.records.create(p.containerId),
        ref = { kind: 'record' as const, id: record.id };
      p.layer.tagObject({ ref, projectId: p.projectId, expectedRevision: record.revision }, [
        p.tagId,
      ]);
      return ref;
    };
    const first = row(),
      second = row();
    const read = (ref: typeof first) => p.layer.readObject(p.projectId, ref);
    const set = (ref: typeof first, value: string) =>
      p.layer.setValues(
        { projectId: p.projectId, ref, expectedRevision: read(ref).revision },
        { [columnId]: value }
      );
    set(first, '1,200');
    set(second, '待查');
    const target = { containerId: p.containerId, columnId, type: 'number' } as const;
    const preview = () => ok(previewColumnType(p.db, p.projectId, target));
    const confirm = (confirmation: ReturnType<typeof preview>) =>
      p.apply({ ...p.target(), ...target, kind: 'confirm', confirmation });
    const stale = preview();
    expect(stale).toMatchObject({ affected: 2, cleared: 1 });
    set(second, '面议');
    expect(confirm(stale)).toMatchObject({ ok: false, code: 'preview_stale' });
    expect(p.layout().revision).toBe(1);
    expect(read(first).values[columnId]).toBe('1,200');
    const final = preview();
    expect(final.samples).toEqual(
      expect.arrayContaining([
        { object: first, from: '1,200', to: '1200' },
        { object: second, from: '面议', to: null },
      ])
    );
    const changed = ok(confirm(final));
    assert(changed.changeId);
    expect(read(first).values[columnId]).toBe(1200);
    expect(read(second).values[columnId]).toBeUndefined();
    expect(p.layout().columns[0].type).toBe('number');
    ok(p.apply({ ...p.target(), kind: 'rename', columnId, name: '单价' }));
    ok(p.apply({ ...p.target(), kind: 'undo', changeId: changed.changeId }));
    expect(p.layout().columns[0]).toMatchObject({ type: 'text', label: '单价' });
    expect([read(first).values[columnId], read(second).values[columnId]]).toEqual([
      '1,200',
      '面议',
    ]);
    for (const type of ['relation', 'image', 'assignee', 'recurrence'] as const) {
      const failed = p.apply({ ...p.target(), kind: 'create', name: type, type, viewId: null });
      expect(failed).toMatchObject({
        ok: false,
        code: 'invalid_definition',
        message: expect.stringContaining('暂不可用'),
      });
      expect(previewColumnType(p.db, p.projectId, { ...target, type })).toMatchObject({
        ok: false,
        code: 'invalid_definition',
      });
    }
    expect(p.fields.list()).toHaveLength(1);
  } finally {
    p.close();
  }
});
it('inserts into the selected view only; deletion disables saved references and undo restores widths, order and conditions', async () => {
  const p = await arrange();
  try {
    for (const id of ['all', 'quotes'])
      editLayout(p.db, p.projectId, p.containerId, p.layout().revision, {
        kind: 'add',
        view: {
          id,
          name: id,
          type: 'grid',
          visibleColumns: [],
          filter: { match: 'all', conditions: [] },
          order: { hasSort: false, sorts: [] },
          group: null,
          rowHeight: 36,
        },
      });
    const { columnId } = ok(
      p.apply({
        ...p.target(),
        kind: 'create',
        name: '阶段',
        type: 'status',
        viewId: 'quotes',
        options: [{ name: '完成', category: 'done', color: 'green' }],
      })
    );
    const editor = p.plugin.documentTypeHooks?.[0]?.readEditorDocument;
    assert(editor);
    const open = () =>
      editor({
        db: adaptDocumentTypeBackendDatabase(p.db),
        documentId: p.containerId,
        documentName: '报价.base',
      });
    expect(open()?.content).toMatchObject({ columns: [{ columnId, type: 'status' }] });
    expect(p.layout().views.map(v => v.visibleColumns)).toEqual([[], [{ columnId }]]);
    const opt = p.fields.list()[0].options[0];
    const updated = ok(
      p.apply({
        ...p.target(),
        kind: 'options',
        columnId,
        options: [{ id: opt.id, name: '已完成' }],
      })
    );
    assert(updated.changeId);
    expect(p.layout().columns[0].options).toEqual([{ ...opt, name: '已完成' }]);
    const patch: Extract<ViewChange, { kind: 'update' }>['patch'] = {
      visibleColumns: [{ columnId, width: 186 }],
      filter: {
        match: 'all' as const,
        conditions: [{ field: columnId, op: 'eq' as const, value: opt.id }],
      },
      order: { hasSort: true as const, sorts: [{ columnId, direction: 'asc' as const }] },
      group: { columnId },
    };
    editLayout(p.db, p.projectId, p.containerId, p.layout().revision, {
      kind: 'update',
      id: 'quotes',
      patch,
    });
    expect(() =>
      editLayout(p.db, p.projectId, p.containerId, p.layout().revision, {
        kind: 'update',
        id: 'quotes',
        patch: { group: { columnId, dateUnit: 'day' } },
      })
    ).toThrow('按日期分组需要日期列');
    const removed = ok(p.apply({ ...p.target(), kind: 'remove', columnId }));
    assert(removed.changeId);
    expect(open()?.content).toMatchObject({
      columns: [],
      views: [{}, { invalidReferences: expect.any(Array) }],
    });
    expect(p.layout()).toMatchObject({
      columns: [],
      views: [
        { visibleColumns: [] },
        {
          visibleColumns: [],
          group: null,
          order: { hasSort: false },
          filter: { conditions: [] },
          invalidReferences: ['filter', 'sort', 'group'].map(usage => ({ columnId, usage })),
        },
      ],
    });
    expect(() =>
      editLayout(p.db, p.projectId, p.containerId, p.layout().revision, {
        kind: 'update',
        id: 'all',
        patch: { visibleColumns: [{ columnId }] },
      })
    ).toThrow('引用了未绑定的字段');
    editLayout(p.db, p.projectId, p.containerId, p.layout().revision, {
      kind: 'update',
      id: 'quotes',
      patch: { name: '本周报价' },
    });
    ok(p.apply({ ...p.target(), kind: 'undo', changeId: removed.changeId }));
    expect(p.layout().views[1]).toMatchObject({ ...patch, name: '本周报价' });
    expect(p.layout().views[1].invalidReferences).toBeUndefined();
    const local = ok(
      previewColumnType(p.db, p.projectId, { containerId: p.containerId, columnId, type: 'select' })
    );
    expect(local).toMatchObject({ affected: 0, cleared: 0 });
    const style = ok(
      p.apply({ ...p.target(), kind: 'confirm', columnId, type: 'select', confirmation: local })
    );
    assert(style.changeId);
    expect(p.layout().columns[0].type).toBe('select');
    ok(p.apply({ ...p.target(), kind: 'undo', changeId: style.changeId }));
    expect(p.layout().columns[0].type).toBe('status');
  } finally {
    p.close();
  }
});
it('rolls back the shared field when the document cannot save and rejects another table’s undo', async () => {
  const p = await arrange();
  try {
    p.db.exec(
      "CREATE TEMP TRIGGER fail_layout BEFORE UPDATE ON base_documents BEGIN SELECT RAISE(ABORT,'不能保存布局'); END"
    );
    expect(
      p.apply({ ...p.target(), kind: 'create', name: '备注', type: 'text', viewId: null })
    ).toMatchObject({ ok: false });
    expect(p.fields.list()).toEqual([]);
    expect(p.layout().revision).toBe(0);
    p.db.exec('DROP TRIGGER fail_layout');
    const { columnId } = ok(
      p.apply({ ...p.target(), kind: 'create', name: '备注', type: 'text', viewId: null })
    );
    const { changeId } = ok(p.apply({ ...p.target(), columnId, kind: 'rename', name: '补充' }));
    assert(changeId);
    expect(
      p.apply({ containerId: p.otherId, expectedLayoutRevision: 0, kind: 'undo', changeId })
    ).toMatchObject({ ok: false, code: 'change_not_found' });
    expect(p.fields.list()[0].name).toBe('补充');
  } finally {
    p.close();
  }
});
