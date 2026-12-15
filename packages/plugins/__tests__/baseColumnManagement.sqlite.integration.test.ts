import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ViewChange } from '../base/src/backend/features/baseDocument/layout';
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import * as workspace from '@plugin/backend/workspaceRuntime';
import {
  createSqliteRecordCollection,
  createSqliteSemanticLayer,
} from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { legacyBaseWorkspace } from './fixtures/baseProject';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { readLayout, readStoredContent } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';
function ok<T>(receipt: BaseCommandReceipt<T>) {
  assert(receipt.ok, JSON.stringify(receipt));
  return receipt.result;
}
async function arrange() {
  const w = await legacyBaseWorkspace();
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
it('removes generation from stored columns on conversion, restoring it only through explicit undo', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId: input } = ok(p.apply({
    ...p.target(), kind: 'create', name: '小节内容', type: 'text', viewId: null,
  }));
  const generation = { kind: 'text', inputColumnIds: [input], template: '总结 {{1}}' } as const;
  const { columnId } = ok(p.apply({
    ...p.target(), kind: 'create', name: '摘要结果', type: 'text', viewId: null, generation,
  }));
  const stored = () => {
    const content = readStoredContent(p.hookDb, p.containerId);
    assert(content.formatVersion === 2);
    return content.columns.find(column => column.columnId === columnId);
  };
  const change = (type: 'text' | 'number') => {
    const target = { containerId: p.containerId, columnId, type };
    const confirmation = ok(previewColumnType(p.db, p.projectId, target));
    return ok(p.apply({ ...p.target(), ...target, kind: 'confirm', confirmation }));
  };
  const first = change('number');
  expect(stored()?.generation).toBeUndefined();
  assert(first.changeId);
  ok(p.apply({ ...p.target(), kind: 'undo', changeId: first.changeId }));
  expect(stored()?.generation?.settings).toEqual(generation);
  change('number');
  change('text');
  expect(stored()?.generation).toBeUndefined();
  expect(p.layout().columns.find(column => column.columnId === columnId)?.generation).toBeUndefined();
});

it('converts a shared field using the initiating table format and restores both presentations on undo', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { db, projectId, containerId, otherId, tagId, layer } = p;
  const { columnId } = ok(p.apply({
    ...p.target(), kind: 'create', name: '比例', type: 'percent', viewId: null,
  }));
  editLayout(db, projectId, otherId, 0, { kind: 'bind', columns: [{ columnId, tagId, type: 'number' }] });
  const otherType = () => readLayout(db, otherId).columns[0].type;
  layer.setTagFields(tagId, [{ propertyId: columnId, defaultValue: 0.25 }]);
  const defaultValue = () => layer.listTags().find(t => t.id === tagId)?.fields[0].defaultValue;
  // 唯一的一格在另一张表。默认值与已有格都按发起表显示，撤回后各表恢复原来的读法。
  const record = p.records.create(otherId);
  const ref = { kind: 'record' as const, id: record.id };
  layer.tagObject({ ref, projectId, expectedRevision: record.revision }, [tagId]);
  const read = () => layer.readObject(projectId, ref).values[columnId];
  expect(otherType()).toBe('number');
  expect(read()).toBe(0.25);
  const target = { containerId, columnId, type: 'text' } as const;
  const confirmation = ok(previewColumnType(db, projectId, target));
  expect(confirmation).toMatchObject({ affected: 1, cleared: 0, samples: [{ from: '0.25', to: '25%' }] });
  const { changeId } = ok(p.apply({ ...p.target(), ...target, kind: 'confirm', confirmation }));
  assert(changeId);
  expect([otherType(), read(), defaultValue()]).toEqual(['text', '25%', '25%']);
  ok(p.apply({ ...p.target(), kind: 'undo', changeId }));
  expect(p.layout().columns[0].type).toBe('percent');
  expect([otherType(), read(), defaultValue()]).toEqual(['number', 0.25, 0.25]);
});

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
    const beforeLayoutEdit = preview();
    expect(beforeLayoutEdit.expectedLayoutRevision).toBe(1);
    editLayout(p.db, p.projectId, p.containerId, 1, {
      kind: 'add',
      view: {
        id: 'audit',
        name: '复核',
        type: 'grid',
        visibleColumns: [{ columnId }],
        order: { hasSort: false, sorts: [] },
        filter: { match: 'all', conditions: [] },
        group: null,
        rowHeight: 36,
      },
    });
    expect(confirm(beforeLayoutEdit)).toMatchObject({ ok: false, code: 'preview_stale' });
    const final = preview();
    expect(final.expectedLayoutRevision).toBe(2);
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
      expect(ok(previewColumnType(p.db, p.projectId, { ...target, type }))).toMatchObject({
        affected: 2,
        cleared: 2,
      });
    }
    expect(p.fields.list()).toHaveLength(1);
  } finally {
    p.close();
  }
});
it('adds fields to each view; deletion disables saved references and undo restores widths, order and conditions', async () => {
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
        db: p.hookDb,
        documentId: p.containerId,
        documentName: '报价.base',
      });
    expect(open()?.content).toMatchObject({ columns: [{ columnId, type: 'status' }] });
    expect(p.layout().views.map(v => v.visibleColumns)).toEqual([[{ columnId }], [{ columnId }]]);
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
          filter: { terms: [] },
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
    expect(p.layout().views[1]).toMatchObject({
      ...patch,
      filter: { kind: 'all', terms: [{ kind: 'equals', fieldId: columnId, value: opt.id }] },
      name: '本周报价',
    });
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

it('adopts a pre-migration binding and restores its selected value from the saved receipt after reopening the SQLite file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linnya-base-fields-test-'));
  const path = join(directory, 'workspace.sqlite');
  async function upgradeAndClose() {
    const p = await legacyBaseWorkspace(path, 1);
    try {
      const { db, projectId, tableId: containerId } = p;
      const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
      const layer = createSqliteSemanticLayer(db, documents);
      const tagId = layer.defineTag({ name: '样品' }).id;
      const field = createSemanticFieldPort(db, projectId, tagId).create({
        name: '检查结果',
        valueType: 'select',
        options: [{ name: '通过', category: 'done', color: 'green' }],
      });
      const row = createSqliteRecordCollection(db, projectId, {
        documents,
        acceptsRecords: type => type === 'base',
      }).create(containerId);
      const ref = { kind: 'record' as const, id: row.id };
      const tagged = layer.tagObject({ projectId, ref, expectedRevision: row.revision }, [tagId]);
      layer.setValues(
        { projectId, ref, expectedRevision: tagged.revision },
        { [field.id]: field.options[0].id }
      );
      editLayout(db, projectId, containerId, 0, {
        kind: 'bind',
        columns: [{ columnId: field.id, type: 'status' }],
      });
      const migrationDb = adaptPluginMigrationDatabase(db);
      for (const migration of p.plugin.pluginMigrations ?? [])
        if (migration.version > 1) migration.up(migrationDb);
      const options = {
        kind: 'options',
        columnId: field.id,
        containerId,
        expectedLayoutRevision: 1,
        options: [{ name: '待复检', category: 'review', color: 'orange' }],
      } as const;
      expect(changeColumn(db, projectId, options)).toMatchObject({
        ok: false,
        code: 'invalid_tag',
      });
      const edited = ok(changeColumn(db, projectId, { ...options, tagId }));
      assert(edited.changeId);
      expect(layer.readObject(projectId, ref).values).toEqual({});
      return { containerId, projectId, ref, field, changeId: edited.changeId };
    } finally {
      p.close();
    }
  }
  try {
    const { containerId, projectId, ref, field, changeId } = await upgradeAndClose();
    const db = new Database(path, { fileMustExist: true });
    const publish = vi
      .spyOn(workspace, 'publishWorkspaceDocumentUpdated')
      .mockImplementation(() => {});
    try {
      expect(readLayout(db, containerId).columns[0]).toMatchObject({
        type: 'status',
        options: [{ name: '待复检', category: 'review', color: 'orange' }],
      });
      ok(
        changeColumn(db, projectId, {
          kind: 'undo',
          containerId,
          changeId,
          expectedLayoutRevision: 2,
        })
      );
      expect(readLayout(db, containerId).columns[0].options).toEqual(field.options);
      const layer = createSqliteSemanticLayer(db, {
        read: id => readWorkspaceDocumentIdentity(db, id),
      });
      expect(layer.readObject(projectId, ref).values[field.id]).toBe(field.options[0].id);
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ documentId: containerId, versionNumber: 3 })
      );
    } finally {
      publish.mockRestore();
      db.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('resolves a legacy relation target from its unique existing tag and refuses an ambiguous target without creating a field', async () => {
  const p = await arrange();
  try {
    const target = p.otherId;
    const suppliers = p.layer.defineTag({ name: '供应商' }).id;
    const bind = (tagId: string, name: string, revision: number) =>
      ok(
        p.apply({
          kind: 'create',
          containerId: target,
          expectedLayoutRevision: revision,
          tagId,
          name,
          type: 'text',
          viewId: null,
        })
      );
    bind(suppliers, '商号', 0);
    const link = {
      ...p.target(),
      kind: 'create',
      type: 'relation',
      name: '供货方',
      viewId: null,
      targetTableId: target,
    } as const;
    expect(p.apply({ ...link, targetTableId: 'missing' })).toMatchObject({
      ok: false,
      code: 'table_unavailable',
    });
    ok(p.apply(link));
    expect(p.fields.list()[0].targetTagId).toBe(suppliers);
    bind(p.tagId, '历史报价', 1);
    expect(p.apply({ ...link, expectedLayoutRevision: 1, name: '备用供货方' })).toMatchObject({
      ok: false,
      code: 'invalid_tag',
    });
    expect(p.layout().columns).toHaveLength(1);
    expect(p.layout().revision).toBe(1);
  } finally {
    p.close();
  }
});

it('在指定视图左右插列，在其他视图末尾追加，删列后收窄冻结范围', async () => {
  const p = await arrange();
  try {
    const add = (name: string, placement?: { anchorColumnId: string; side: 'left' | 'right' }) =>
      ok(p.apply({ ...p.target(), kind: 'create', viewId: p.layout().views[0]?.id ?? null, name, type: 'text', placement })).columnId;
    const anchor = add('索引');
    for (const id of ['first', 'second']) {
      editLayout(p.db, p.projectId, p.containerId, p.layout().revision, { kind: 'add', view: {
        id, name: id, type: 'grid', rowHeight: 36, frozenColumnCount: 3, visibleColumns: [{ columnId: anchor }],
        filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] }, group: null,
      } });
    }
    const left = add('成本', { anchorColumnId: anchor, side: 'left' });
    const right = add('作者', { anchorColumnId: anchor, side: 'right' });
    expect(p.layout().views.map(view => view.visibleColumns.map(slot => slot.columnId))).toEqual([
      [left, anchor, right], [anchor, left, right],
    ]);
    expect(p.apply({ ...p.target(), kind: 'create', viewId: 'first', name: '无效位置', type: 'text',
      placement: { anchorColumnId: 'missing', side: 'left' } })).toMatchObject({ ok: false, code: 'invalid_placement' });
    expect(p.fields.list().map(field => field.name)).not.toContain('无效位置');
    ok(p.apply({ ...p.target(), kind: 'remove', columnId: left }));
    expect(p.layout().views.map(view => view.frozenColumnCount)).toEqual([2, 2]);
  } finally { p.close(); }
});
