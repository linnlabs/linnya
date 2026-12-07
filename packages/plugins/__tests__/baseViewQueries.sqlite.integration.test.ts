import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import type {
  SemanticRecordCondition,
  SemanticRecordChange,
} from '@plugin/backend/semanticRecords';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { baseWorkspace } from './fixtures/baseProject';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';

it('filters a purchase register by each scalar storage and retains nested conditions across field deletion and undo', async () => {
  const p = await baseWorkspace();
  try {
    const { db, projectId, tableId: containerId } = p;
    const tagId = createHostSemanticLayer(db).defineTag({ name: '采购' }).id;
    const layout = () => readLayout(db, containerId);
    const add = (name: string, type: BaseColumnTypeId, choice = false) => {
      const r = changeColumn(db, projectId, {
        kind: 'create',
        containerId,
        tagId,
        name,
        type,
        viewId: null,
        expectedLayoutRevision: layout().revision,
        options: choice ? [{ name: '第一' }, { name: '第二' }] : undefined,
      });
      assert(r.ok);
      return r.result.columnId;
    };
    const title = add('品名', 'text'),
      number = add('单价', 'number'),
      url = add('目录链接', 'url'),
      day = add('到货日', 'date'),
      instant = add('审核时刻', 'datetime'),
      flag = add('批准', 'checkbox'),
      choice = add('渠道', 'select', true),
      status = add('阶段', 'status', true),
      multi = add('分类', 'multi_select', true);
    const option = (id: string, index: number) => {
      const item = layout().columns.find(c => c.columnId === id)?.options?.[index];
      assert(item);
      return item.id;
    };
    const channel = option(choice, 0),
      ready = option(status, 0),
      a = option(multi, 0),
      b = option(multi, 1);
    const { source, access } = createBaseRows()(db, projectId);
    const samples: Extract<SemanticRecordChange, { kind: 'create' }>['cells'][] = [
      {
        [title]: { value: 'Ａ_100%' },
        [number]: { value: 10 },
        [url]: { value: 'https://example.com/AA' },
        [day]: { value: '2026-01-02' },
        [instant]: { value: '2026-01-02T08:00:00+08:00' },
        [flag]: { value: false },
        [choice]: { value: channel },
        [status]: { value: ready },
        [multi]: { value: [a, b] },
      },
      {
        [title]: { value: '乙' },
        [number]: { value: 5 },
        [flag]: { value: true },
        [multi]: { value: [b] },
      },
      {},
    ];
    const created = access.records.writeBatch(
      samples.map((cells, i) => ({
        kind: 'create',
        expectedRevision: 0,
        containerId,
        positionKey: String(i),
        cells,
      }))
    );
    assert(created.kind === 'written');
    const ids = created.receipts.map(r => r.id);
    const check = async (term: SemanticRecordCondition, expected: number[]) => {
      const page = await source.readWindow({
        containerId,
        sorts: [],
        filter: { kind: 'all', terms: [term] },
        columnIds: [],
        window: { kind: 'range', start: 0, limit: 10 },
      });
      expect(page.rows.map(r => r.rowId)).toEqual(expected.map(i => ids[i]));
    };
    await check({ fieldId: title, kind: 'contains', value: 'a_100%' }, [0]);
    await check({ fieldId: url, kind: 'contains', value: '/aa' }, [0]);
    await check({ fieldId: number, kind: 'between', min: 5, max: 10 }, [0, 1]);
    await check({ fieldId: day, kind: 'gt', value: '2026-01-01' }, [0]);
    await check({ fieldId: instant, kind: 'equals', value: '2026-01-02T00:00:00Z' }, [0]);
    await check({ fieldId: flag, kind: 'checked', value: false }, [0, 2]);
    await check({ fieldId: flag, kind: 'equals', value: false }, [0]);
    await check({ fieldId: choice, kind: 'equals', value: channel }, [0]);
    await check({ fieldId: status, kind: 'any_of', optionIds: [ready] }, [0]);
    await check({ fieldId: multi, kind: 'none_of', optionIds: [a] }, [1, 2]);
    const view = {
      id: 'review',
      name: '复核',
      type: 'grid',
      visibleColumns: [{ columnId: title }],
      filter: {
        kind: 'all',
        terms: [
          { kind: 'not_empty', fieldId: title },
          { kind: 'any', terms: [{ kind: 'equals', fieldId: number, value: 5 }] },
        ],
      },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    } as const;
    editLayout(db, projectId, containerId, layout().revision, {
      kind: 'add',
      view: {
        ...view,
        visibleColumns: [...view.visibleColumns],
        order: { hasSort: false, sorts: [] },
      },
    });
    const count = () => source.count({ containerId, sorts: [], filter: layout().views[0].filter });
    expect(await count()).toBe(1);
    const deleted = changeColumn(db, projectId, {
      kind: 'remove',
      columnId: number,
      containerId,
      expectedLayoutRevision: layout().revision,
    });
    assert(deleted.ok && deleted.result.changeId);
    expect(layout().views[0].invalidReferences).toEqual([
      { columnId: number, label: '单价', usage: 'filter' },
    ]);
    expect(await count()).toBe(2);
    assert(
      changeColumn(db, projectId, {
        kind: 'undo',
        changeId: deleted.result.changeId,
        containerId,
        expectedLayoutRevision: layout().revision,
      }).ok
    );
    expect(await count()).toBe(1);
  } finally {
    p.close();
  }
});
