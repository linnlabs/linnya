import assert from 'node:assert/strict';
import * as push from '@plugin/backend/pluginRendererPush';
import { expect, it, vi } from 'vitest';
import { baseWorkspace } from './fixtures/baseProject';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';

function ok<T>(result: BaseCommandReceipt<T>) {
  assert(result.ok, JSON.stringify(result));
  return result.result;
}

it('详情栏改动记录：倒序列出每列从什么改成什么，旧值可原样写回，删掉的列和选项不再冒充可恢复', async ({
  onTestFinished,
}) => {
  const notifications = vi
    .spyOn(push, 'broadcastRendererPluginMessage')
    .mockImplementation(() => {});
  onTestFinished(() => notifications.mockRestore());
  const p = await baseWorkspace();
  const { db, projectId } = p;
  try {
    const table = p.tableId;
    const add = (name: string, type: BaseColumnTypeId, options?: { name: string }[]) =>
      ok(
        changeColumn(db, projectId, {
          kind: 'create',
          containerId: table,
          expectedLayoutRevision: readLayout(db, table).revision,
          name,
          type,
          viewId: null,
          ...(options ? { options } : {}),
        })
      ).columnId;
    const name = add('品名', 'text'),
      amount = add('金额', 'number'),
      stage = add('阶段', 'select', [{ name: '询价' }, { name: '下单' }]),
      note = add('备注', 'text');
    const [quote, order] = readLayout(db, table).columns.find(c => c.columnId === stage)?.options ?? [];
    assert(quote && order);
    const { source, access } = createBaseRows()(db, projectId);
    const created = access.records.write({
      kind: 'create',
      containerId: table,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: { [name]: { value: '纸箱' } },
    });
    assert(created.kind === 'written');
    const row = created.receipt.id;
    const version = () => access.records.read(row)?.revision ?? 0;
    const write = async (columnId: string, value: Parameters<typeof source.writeCell>[0]['value']) =>
      expect(
        await source.writeCell({ containerId: table, rowId: row, columnId, expectedVersion: version(), value })
      ).toMatchObject({ ok: true });
    await write(name, '木箱');
    await write(amount, 12);
    await write(stage, quote.id);
    await write(note, '先问价');
    // 移动只改行序，不进改动记录。
    assert(
      access.records.write({ kind: 'move', id: row, expectedRevision: version(), positionKey: 'b0' }).kind ===
        'written'
    );

    const history = await source.readHistory(table, row);
    expect(history.projectId).toBe(projectId);
    expect(history.truncated).toBe(false);
    expect(history.entries.map(entry => [entry.action, entry.columnIds])).toEqual([
      ['set_props', [note]],
      ['set_props', [stage]],
      ['set_props', [amount]],
      ['set_props', [name]],
      ['create', [name]],
    ]);
    expect(history.entries.every(entry => entry.actor.kind === 'user')).toBe(true);
    expect(history.entries[1].changes).toEqual([
      { columnId: stage, label: '阶段', beforeText: '', afterText: '询价', before: null, restorable: true },
    ]);
    expect(history.entries[3].changes).toEqual([
      { columnId: name, label: '品名', beforeText: '纸箱', afterText: '木箱', before: '纸箱', restorable: true },
    ]);

    // 恢复就是把旧值按当前版本写回：记成最新一条改动，值回到旧值。
    await write(name, history.entries[3].changes?.[0].before ?? null);
    const restored = await source.readHistory(table, row);
    expect(restored.entries[0].changes).toEqual([
      expect.objectContaining({ columnId: name, beforeText: '木箱', afterText: '纸箱' }),
    ]);
    expect(access.records.read(row)?.values[name]).toBe('纸箱');

    // 删掉“询价”选项后，旧值已不合当前定义：照实说明，不提供恢复；删掉的列整条不再显示。
    ok(
      changeColumn(db, projectId, {
        kind: 'options',
        containerId: table,
        expectedLayoutRevision: readLayout(db, table).revision,
        columnId: stage,
        options: [{ id: order.id, name: order.name }],
      })
    );
    ok(
      changeColumn(db, projectId, {
        kind: 'remove',
        containerId: table,
        expectedLayoutRevision: readLayout(db, table).revision,
        columnId: note,
      })
    );
    const later = await source.readHistory(table, row);
    expect(later.entries.some(entry => entry.columnIds.includes(note))).toBe(false);
    expect(later.entries.find(entry => entry.columnIds.includes(stage))?.changes).toEqual([
      { columnId: stage, label: '阶段', beforeText: '', afterText: '（已不适用的旧值）', before: null, restorable: true },
    ]);
    await expect(source.readHistory(p.otherId, row)).rejects.toThrow('这条记录不在这张表中');
  } finally {
    p.close();
  }
});

// 改动记录里的值是详情栏的记录摘要，日期写法、千分位、小数位、前后缀要和网格同一列看到的一样。
it('详情栏改动记录按列的显示格式写日期、时刻和数字', async ({ onTestFinished }) => {
  const notifications = vi
    .spyOn(push, 'broadcastRendererPluginMessage')
    .mockImplementation(() => {});
  onTestFinished(() => notifications.mockRestore());
  const p = await baseWorkspace();
  const { db, projectId } = p;
  try {
    const table = p.tableId;
    const add = (
      name: string,
      type: BaseColumnTypeId,
      settings: NonNullable<Extract<BaseColumnMutation, { kind: 'create' }>['settings']>
    ) =>
      ok(
        changeColumn(db, projectId, {
          kind: 'create',
          containerId: table,
          expectedLayoutRevision: readLayout(db, table).revision,
          name,
          type,
          viewId: null,
          settings,
        })
      ).columnId;
    const due = add('截稿', 'date', { dateFormat: 'long' }),
      meeting = add('碰头', 'datetime', { dateFormat: 'slash', timeFormat: '12h' }),
      hours = add('工时', 'number', { decimalPlaces: 1, useGrouping: true, prefix: '约 ', suffix: ' 小时' });
    const { source, access } = createBaseRows()(db, projectId);
    const created = access.records.write({
      kind: 'create',
      containerId: table,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: {
        [due]: { value: '2026-12-20' },
        [meeting]: { value: new Date(2026, 11, 20, 14, 5).toISOString() },
        [hours]: { value: 1200 },
      },
    });
    assert(created.kind === 'written');
    const row = created.receipt.id;
    const version = () => access.records.read(row)?.revision ?? 0;
    const write = async (columnId: string, value: Parameters<typeof source.writeCell>[0]['value']) =>
      expect(
        await source.writeCell({ containerId: table, rowId: row, columnId, expectedVersion: version(), value })
      ).toMatchObject({ ok: true });
    await write(due, '2026-12-21');
    await write(meeting, new Date(2026, 11, 21, 9, 30).toISOString());
    await write(hours, 1234.56);

    const changes = (await source.readHistory(table, row)).entries.flatMap(entry =>
      entry.action === 'set_props' ? (entry.changes ?? []) : []
    );
    expect(changes.map(c => [c.label, c.beforeText, c.afterText])).toEqual([
      ['工时', '约 1,200.0 小时', '约 1,234.6 小时'],
      ['碰头', '2026/12/20 下午 2:05', '2026/12/21 上午 9:30'],
      ['截稿', '2026年12月20日', '2026年12月21日'],
    ]);
    // 写回用的仍是存储原值，不是显示文字。
    expect(changes.find(c => c.label === '截稿')?.before).toBe('2026-12-20');
  } finally {
    await p.close();
  }
});
