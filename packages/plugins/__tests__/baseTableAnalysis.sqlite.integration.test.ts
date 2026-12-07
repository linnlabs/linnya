import { expect, it } from 'vitest';
import { z } from 'zod';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { exportCsv } from '../base/src/backend/features/csv/exportView';
import { baseWorkspace } from './fixtures/baseProject';
import { attachProjectCli } from './fixtures/baseCli';

it.each(['date', 'datetime'] as const)(
  'keeps counts and rows together across year and month boundaries for %s',
  async type => {
    const p = await attachProjectCli(await baseWorkspace());
    try {
      const table = p.tableId;
      const { columnId } = z.object({ columnId: z.string() }).parse(
        await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
          type,
          name: '交割',
        })
      );
      const days = ['2024-12-29', '2024-12-30', '2025-01-01', '2025-01-31', '2025-02-01'];
      await p.command(
        ['write', 'batch', table, '--file', p.locator],
        [
          ...days.map(day => ({
            op: 'add',
            cells: {
              [columnId]: type === 'date' ? day : new Date(day + 'T00:15:00').toISOString(),
            },
          })),
          { op: 'add', cells: {} },
        ]
      );
      const filter = {
        kind: 'any',
        terms: [
          { kind: 'all', terms: [{ fieldId: columnId, kind: 'not_empty' }] },
          { fieldId: columnId, kind: 'empty' },
        ],
      };
      await p.command(['structure', 'view-add', table, '1', '--file', p.locator], {
        id: 'calendar',
        name: '交割计划',
        type: 'grid',
        filter,
        group: { columnId, dateUnit: 'week' },
        order: { hasSort: false, sorts: [] },
        rowHeight: 36,
      });
      const groups = () => p.command(['read', 'groups', table, '--view', 'calendar']);
      const read = async (key: string | null) =>
        z
          .object({ rows: z.array(z.object({ cells: z.record(z.string(), z.unknown()) })) })
          .parse(
            await p.command([
              'read',
              'rows',
              table,
              '--view',
              'calendar',
              '--group-key',
              JSON.stringify(key),
            ])
          )
          .rows.map(r => r.cells[columnId]);
      expect(await groups()).toMatchObject({
        groups: [
          { key: '2024-W52', count: 1 },
          { key: '2025-W01', count: 2 },
          { key: '2025-W05', count: 2 },
          { key: null, count: 1 },
        ],
      });
      const values = days.map(day =>
        type === 'date' ? day : new Date(day + 'T00:15:00').toISOString()
      );
      expect(await read('2025-W01')).toEqual(values.slice(1, 3));
      expect(await read(null)).toEqual([null]);
      await p.command(['structure', 'view-update', table, 'calendar', '2', '--file', p.locator], {
        group: { columnId, dateUnit: 'month' },
      });
      expect(await groups()).toMatchObject({
        groups: [
          { key: '2024-12', count: 2 },
          { key: '2025-01', count: 2 },
          { key: '2025-02', count: 1 },
          { key: null, count: 1 },
        ],
      });
      expect(await read('2025-01')).toEqual(values.slice(2, 4));
    } finally {
      await p.close();
    }
  }
);

it('keeps filtered totals and formatted prices independent from stored values and export', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    const ids: string[] = [];
    for (const [name, type] of [
      ['报价', 'number'],
      ['备注', 'text'],
    ])
      ids.push(
        z
          .object({ columnId: z.string() })
          .parse(
            await p.command(
              ['structure', 'column-add', table, String(ids.length), '--file', p.locator],
              { type, name }
            )
          ).columnId
      );
    const [price, note] = ids;
    const rowIds = z
      .object({ receipts: z.array(z.object({ id: z.string() })) })
      .parse(
        await p.command(
          ['write', 'batch', table, '--file', p.locator],
          [1234.567, 0, null, 19].map((value, i) => ({
            op: 'add',
            cells: { [price]: value, [note]: i === 3 ? '取消' : '入账' },
          }))
        )
      )
      .receipts.map(r => r.id);
    await p.command(['structure', 'view-add', table, '2', '--file', p.locator], {
      id: 'paid',
      name: '入账',
      type: 'grid',
      filter: { kind: 'all', terms: [{ fieldId: note, kind: 'equals', value: '入账' }] },
      group: null,
      order: { hasSort: false, sorts: [] },
      rowHeight: 36,
      statistics: { [price]: 'average', [note]: 'filled' },
    });
    const stats = () => p.command(['read', 'statistics', table, '--view', 'paid']);
    expect(await stats()).toEqual({
      count: 3,
      columns: {
        [price]: {
          filled: 2,
          unfilled: 1,
          numeric: { sum: 1234.567, average: 617.2835, min: 0, max: 1234.567 },
        },
        [note]: { filled: 3, unfilled: 0 },
      },
    });
    await p.command(['structure', 'column-format', table, price, '3', '--file', p.locator], {
      decimalPlaces: 2,
      useGrouping: true,
      prefix: '¥',
      suffix: ' 万',
    });
    await p.command(['structure', 'column-format', table, note, '4', '--file', p.locator], {
      multiline: true,
    });
    expect(await p.command(['read', 'row', table, rowIds[0]])).toMatchObject({
      version: 1,
      cells: { [price]: 1234.567 },
      presentation: { [price]: { text: '¥1,234.57 万', sortKey: 1234.567 } },
    });
    const exported = await exportCsv(p.db, createBaseRows()(p.db, p.projectId), table, 'paid');
    expect(exported.text).toContain('1234.567');
    expect(exported.text).not.toContain('¥');
    expect(
      await p.command(
        ['structure', 'column-format', table, note, '5', '--file', p.locator],
        { prefix: '¥' },
        1
      )
    ).toMatchObject({ code: 'invalid_definition' });
    await p.command(
      ['structure', 'view-update', table, 'paid', '5', '--file', p.locator],
      { statistics: { [note]: 'sum' } },
      1
    );
    const args = ['write', 'set-column', table, price, '--file', p.locator];
    const rows = rowIds.slice(0, 2).map(rowId => ({ rowId, expectedVersion: 1 }));
    expect(
      await p.command(args, { rows: [rows[0], { ...rows[1], expectedVersion: 0 }], value: 10 }, 1)
    ).toMatchObject({ code: 'revision_conflict', rowId: rowIds[1] });
    expect(await p.command(['read', 'row', table, rowIds[0]])).toMatchObject({
      version: 1,
      cells: { [price]: 1234.567 },
    });
    expect(await p.command(args, { rows, value: 10 })).toEqual(
      rows.map(r => ({ rowId: r.rowId, version: 2 }))
    );
    expect(await stats()).toMatchObject({
      columns: { [price]: { numeric: { sum: 20, min: 10, max: 10, average: 10 } } },
    });
    await p.command(['structure', 'view-update', table, 'paid', '5', '--file', p.locator], {
      filter: { kind: 'all', terms: [{ fieldId: note, kind: 'equals', value: '未登记' }] },
    });
    expect(await stats()).toMatchObject({
      count: 0,
      columns: {
        [price]: {
          filled: 0,
          unfilled: 0,
          numeric: { sum: 0, min: null, max: null, average: null },
        },
      },
    });
  } finally {
    await p.close();
  }
});

it('assigns a person, a custom status and several tags to the same selection', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    for (const [i, spec] of [
      {
        type: 'status',
        name: '流程',
        options: [
          { name: '登记', category: 'todo' },
          { name: '校核', category: 'doing' },
        ],
      },
      { type: 'multi_select', name: '标签', options: [{ name: '纸本' }, { name: '数字' }] },
      { type: 'assignee', name: '执行者' },
    ].entries())
      await p.command(['structure', 'column-add', table, String(i), '--file', p.locator], spec);
    const structure = z
      .object({
        columns: z.array(
          z.object({ columnId: z.string(), options: z.array(z.object({ id: z.string() })) })
        ),
      })
      .parse(await p.command(['read', 'structure', table]));
    const [status, tags, person] = structure.columns;
    const seeded = z.object({ receipts: z.array(z.object({ id: z.string() })) }).parse(
      await p.command(
        ['write', 'batch', table, '--file', p.locator],
        [
          { op: 'add', cells: {} },
          { op: 'add', cells: {} },
        ]
      )
    );
    const actor = { kind: 'actor', actor: { kind: 'user', id: 'local' } };
    const values = {
      [status.columnId]: status.options[1].id,
      [tags.columnId]: tags.options.map(o => o.id),
      [person.columnId]: actor,
    };
    let version = 1;
    for (const [id, value] of Object.entries(values)) {
      const rows = seeded.receipts.map(r => ({ rowId: r.id, expectedVersion: version }));
      expect(
        await p.command(['write', 'set-column', table, id, '--file', p.locator], { value, rows })
      ).toEqual(rows.map(r => ({ rowId: r.rowId, version: version + 1 })));
      version++;
    }
    for (const r of seeded.receipts)
      expect(await p.command(['read', 'row', table, r.id])).toMatchObject({
        version,
        cells: values,
      });
  } finally {
    await p.close();
  }
});
