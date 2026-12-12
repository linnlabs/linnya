import assert from 'node:assert/strict';
import * as push from '@plugin/backend/pluginRendererPush';
import { expect, it, vi } from 'vitest';
import { baseWorkspace } from './fixtures/baseProject';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';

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
