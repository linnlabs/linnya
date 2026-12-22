import type { BaseLayout } from '../base/src/shared/features/baseDocument/layout';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { attachProjectCli } from './fixtures/baseCli';
import { exportCsv } from './fixtures/baseCsvExport';
import { baseWorkspace } from './fixtures/baseProject';

const receipt = z.object({
  receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]),
});
const created = z.object({ columnId: z.string() });
const row = z.object({
  version: z.number(),
  cells: z.record(z.string(), z.unknown()),
  presentation: z.record(z.string(), z.object({ text: z.string() })).optional(),
});

/** 七种显示列的共用步骤：按 CLI 建列、加行、读行。 */
async function displayFixture() {
  const p = await attachProjectCli(await baseWorkspace());
  const { db, tableId, command, locator } = p;
  const revision = () => String(readLayout(db, tableId).revision);
  return {
    ...p,
    revision,
    addColumn: async (spec: object) =>
      created.parse(
        await command(['structure', 'column-add', tableId, revision(), '--file', locator], spec)
      ).columnId,
    addRow: async (cells: object) =>
      receipt.parse(await command(['write', 'add', tableId, '--file', locator], cells)).receipts[0],
    readRow: async (id: string) => row.parse(await command(['read', 'row', tableId, id])),
  };
}

it('numbers existing rows when an auto-number column is added, numbers new rows next, and rejects every manual write', async () => {
  const p = await displayFixture();
  try {
    const { db, projectId, tableId, command, locator, addColumn, addRow } = p;
    const readCells = p.readRow;

    const name = await addColumn({ name: '名称', type: 'text' });
    const first = await addRow({ [name]: '框架协议' });
    const second = await addRow({ [name]: '补充协议' });

    // 建列时给已有的行按顺序编号；前缀和位数只影响显示，存的是号码。
    const contract = await addColumn({
      name: '编号',
      type: 'autonumber',
      settings: { prefix: 'HT-', digits: 4 },
    });
    const firstRead = await readCells(first.id);
    expect(firstRead.cells[contract]).toBe(1);
    // Agent 读到的是显示文字 HT-0001，写回仍用号码。
    expect(firstRead.presentation?.[contract]?.text).toBe('HT-0001');
    expect((await readCells(second.id)).cells[contract]).toBe(2);
    expect(readLayout(db, tableId).columns.find(c => c.columnId === contract)).toMatchObject({
      type: 'autonumber',
      settings: { prefix: 'HT-', digits: 4 },
    });

    // 新增的行在同一次写入里拿到下一个号码。
    const third = await addRow({ [name]: '保密协议' });
    expect((await readCells(third.id)).cells[contract]).toBe(3);

    // 复制行得新号码；删行不收回号码，恢复时号码不变。
    const copy = z
      .object({ rowId: z.string() })
      .parse(
        await command(['write', 'duplicate', tableId, second.id, String((await readCells(second.id)).version)])
      );
    expect((await readCells(copy.rowId)).cells[contract]).toBe(4);
    await command(['write', 'delete', tableId, copy.rowId, String((await readCells(copy.rowId)).version)]);
    const renewed = await addRow({ [name]: '续签' });
    expect((await readCells(renewed.id)).cells[contract]).toBe(5);
    await command(['write', 'restore', tableId, copy.rowId, String((await readCells(copy.rowId)).version)]);
    expect((await readCells(copy.rowId)).cells[contract]).toBe(4);

    // Agent 命令：写入、清空、新增时带号码都拒绝，原值不动。
    const { version } = await readCells(third.id);
    const rejected = z.object({ message: z.string() });
    for (const value of ['9', 'null']) {
      const failure = rejected.parse(
        await command(
          ['write', 'set', tableId, third.id, String(version), contract, value],
          undefined,
          1
        )
      );
      expect(failure.message).toContain('只读的系统列');
    }
    rejected.parse(
      await command(['write', 'add', tableId, '--file', locator], { [contract]: 7 }, 1)
    );
    expect((await readCells(third.id)).cells[contract]).toBe(3);

    // 人在表格里写同样拒绝。
    const { source } = createBaseRows()(db, projectId);
    expect(
      await source.writeCell({
        containerId: tableId,
        rowId: first.id,
        columnId: contract,
        expectedVersion: (await readCells(first.id)).version,
        value: 5,
      })
    ).toMatchObject({ ok: false });

    // 号码不能改成别的类型，别的列也不能改成自动编号。
    await command(['read', 'column-preview', tableId, contract, 'number'], undefined, 1);
    await command(['read', 'column-preview', tableId, name, 'autonumber'], undefined, 1);
  } finally {
    await p.close();
  }
}, 60000);

it('duplicates an auto-number column as a new sequence numbered from 1 in the current row order, keeping prefix and digits', async () => {
  const p = await displayFixture();
  try {
    const { db, tableId, command, addColumn, addRow, readRow } = p;
    const name = await addColumn({ name: '名称', type: 'text' });
    const first = await addRow({ [name]: '甲' });
    const second = await addRow({ [name]: '乙' });
    const contract = await addColumn({ name: '编号', type: 'autonumber', settings: { prefix: 'HT-', digits: 4 } });
    const third = await addRow({ [name]: '丙' });
    // 把“丙”拖到最上面：原列号码不动（甲 1、乙 2、丙 3），表里的行序变成 丙、甲、乙。
    await command(['write', 'move', tableId, third.id, String((await readRow(third.id)).version), '!']);

    const viewId = 'numbers';
    editLayout(db, p.projectId, tableId, readLayout(db, tableId).revision, {
      kind: 'add',
      view: {
        id: viewId,
        name: '编号',
        type: 'grid',
        rowHeight: 36,
        visibleColumns: [{ columnId: name }, { columnId: contract }],
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
        group: null,
      },
    });
    const { columnId: copy } = created.parse(
      await command(['structure', 'column-duplicate', tableId, contract, p.revision(), viewId])
    );
    const numbers = async (columnId: string) =>
      Promise.all([third, first, second].map(async row => (await readRow(row.id)).cells[columnId]));
    expect(await numbers(contract)).toEqual([3, 1, 2]);
    // 副本是一列新的编号，按现在的行序从 1 编，不照抄原号码。
    expect(await numbers(copy)).toEqual([1, 2, 3]);
    expect((await readRow(third.id)).presentation?.[copy]?.text).toBe('HT-0001');
    expect(readLayout(db, tableId).columns.find(c => c.columnId === copy)).toMatchObject({
      type: 'autonumber',
      settings: { prefix: 'HT-', digits: 4 },
    });

    // 之后新增的行在两列各取下一个号；副本同样只由宿主分配，手写拒绝。
    const fourth = await addRow({ [name]: '丁' });
    expect((await readRow(fourth.id)).cells).toMatchObject({ [contract]: 4, [copy]: 4 });
    await command(
      ['write', 'set', tableId, fourth.id, String((await readRow(fourth.id)).version), copy, '9'],
      undefined,
      1
    );
    expect((await readRow(fourth.id)).cells[copy]).toBe(4);
  } finally {
    await p.close();
  }
});

it('stores what people type in the six writable display columns in one canonical form, retypes same-storage columns without touching values and round-trips them through CSV', async () => {
  const p = await displayFixture();
  try {
    const { db, projectId, tableId, command, locator, addColumn, addRow, readRow, revision } = p;
    const amount = await addColumn({ name: '金额', type: 'number' });
    const share = await addColumn({ name: '占比', type: 'percent', settings: { decimalPlaces: 1 } });
    const score = await addColumn({ name: '评分', type: 'rating', settings: { ratingMax: 10 } });
    const phone = await addColumn({ name: '电话', type: 'phone' });
    const mail = await addColumn({ name: '邮箱', type: 'email' });
    const tint = await addColumn({ name: '色板', type: 'color' });

    const written = await addRow({
      [amount]: -12.5,
      [share]: '120%',
      [score]: '8/10',
      [phone]: '  +86 138 0000 0000 ',
      [mail]: 'ann@example.org',
      [tint]: ['#abc', 'rgb(31, 111, 235)'],
    });
    const before = await readRow(written.id);
    expect(before.cells).toMatchObject({
      [amount]: -12.5,
      [share]: 1.2,
      [score]: 8,
      [phone]: '+86 138 0000 0000',
      [mail]: 'ann@example.org',
      [tint]: '#AABBCC, #1F6FEB',
    });
    expect(before.presentation?.[share]?.text).toBe('120%');
    expect(before.presentation?.[score]?.text).toBe('8/10');

    // 每种列的错写法都整行不收，说明里写清该怎么写。
    const rejected = z.object({ message: z.string() });
    for (const [columnId, value, hint] of [
      [score, 11, '0 到 10'],
      [mail, 'ann@localhost', '邮箱'],
      [tint, 'rgba(0, 0, 0, 0.5)', '色值'],
      [share, '二成', '百分号'],
    ] as const) {
      const failure = rejected.parse(
        await command(['write', 'add', tableId, '--file', locator], { [columnId]: value }, 1)
      );
      expect(failure.message).toContain(hint);
    }

    // 数字改货币只换显示：预览不清任何值，确认后原值不动，显示带上币种；撤回回到数字。
    const preview = z
      .object({ affected: z.number(), cleared: z.number(), expectedLayoutRevision: z.number() })
      .passthrough()
      .parse(await command(['read', 'column-preview', tableId, amount, 'currency']));
    expect(preview).toMatchObject({ cleared: 0 });
    const { changeId } = z.object({ changeId: z.string() }).parse(
      await command(
        ['structure', 'column-confirm', tableId, amount, String(preview.expectedLayoutRevision), 'currency', '--file', locator],
        preview
      )
    );
    const asCurrency = await readRow(written.id);
    expect(asCurrency.cells[amount]).toBe(-12.5);
    expect(asCurrency.presentation?.[amount]?.text).toBe('-12.50 CNY');
    await command(['structure', 'column-format', tableId, amount, revision(), '--file', locator], {
      currency: 'USD',
      decimalPlaces: 0,
    });
    expect((await readRow(written.id)).presentation?.[amount]?.text).toBe('-12.5 USD');
    await command(['structure', 'column-undo', tableId, revision(), changeId]);
    const undone = readLayout(db, tableId).columns.find(c => c.columnId === amount);
    expect(undone?.type).toBe('number');
    expect((await readRow(written.id)).cells[amount]).toBe(-12.5);

    // CSV：百分比写成带 % 的文字，导回同一张表得到同一个小数；评分写号码，颜色写规范色值。
    const runtime = createBaseRows()(db, projectId);
    const exported = await exportCsv(db, runtime, tableId);
    const [header, line] = exported.text.replace(/^\uFEFF/u, '').trim().split(/\r?\n/u);
    expect(header).toContain('占比');
    expect(line).toContain('120%');
    expect(line).toContain(',8,');
    expect(line).toContain('"#AABBCC, #1F6FEB"');
    const imported = await importCsv(db, projectId, runtime, {
      containerId: tableId,
      key: 'display-columns-round-trip',
      createColumns: [],
      expectedRevision: runtime.layoutFor(tableId).revision,
      text: exported.text,
    });
    expect(imported).toMatchObject({ ok: true, committed: 1 });
    const rows = await runtime.source.readWindow({
      containerId: tableId,
      columnIds: [share, score, tint],
      sorts: [],
      window: { kind: 'range', start: 0, limit: 10 },
    });
    expect(rows.rows.map(r => r.cells)).toEqual([
      { [share]: 1.2, [score]: 8, [tint]: '#AABBCC, #1F6FEB' },
      { [share]: 1.2, [score]: 8, [tint]: '#AABBCC, #1F6FEB' },
    ]);
  } finally {
    await p.close();
  }
}, 60000);

it('does not guess whether plain numbers in a percent column are 25% or 0.25%: preview counts them, import writes nothing until a reading is chosen, and the reading binds the import key', async () => {
  const p = await displayFixture();
  try {
    const { db, projectId, tableId, command, directory, addColumn } = p;
    const share = await addColumn({ name: '占比', type: 'percent' });
    const runtime = createBaseRows()(db, projectId);
    const text = '标题,占比\n甲,25\n乙,12.5%\n丙,\n';
    const shares = async () =>
      (
        await runtime.source.readWindow({
          containerId: tableId,
          columnIds: [share],
          sorts: [],
          window: { kind: 'range', start: 0, limit: 20 },
        })
      ).rows.map(r => r.cells[share] ?? null);
    const request = (key: string, percentPlain?: Record<string, 'percent' | 'fraction'>) => ({
      containerId: tableId,
      key,
      createColumns: [],
      expectedRevision: runtime.layoutFor(tableId).revision,
      text,
      ...(percentPlain && { percentPlain }),
    });

    // 预检只数不带 % 的非空格子；两种读法下都读得出数，所以不算有错。
    const preview = previewCsv(db, projectId, runtime, tableId, text);
    expect(preview.invalidCells).toBe(0);
    expect(preview.columns.find(c => c.name === '占比')).toMatchObject({
      fieldId: share,
      plainPercentCells: 1,
    });
    expect(preview.columns.find(c => c.name === '标题')?.plainPercentCells).toBe(0);

    // 没选读法：整次导入被拒，一行都不写。读法指到非百分比列多半是写错了列名，也拒绝。
    const refused = await importCsv(db, projectId, runtime, request('percent-unread'));
    expect(refused).toMatchObject({
      ok: false, committed: 0, message: expect.stringContaining('“占比”中有 1 个单元格的值不含 %'),
    });
    expect(await shares()).toEqual([]);
    expect(() =>
      previewCsv(db, projectId, runtime, tableId, text, { percentPlain: { 标题: 'percent' } })
    ).toThrow('导入百分比列时');

    // 按百分数：25 是 25%；带 % 的格子不论选哪种都按百分数。
    expect(
      await importCsv(db, projectId, runtime, request('percent-read', { 占比: 'percent' }))
    ).toMatchObject({ ok: true, committed: 3 });
    expect(await shares()).toEqual([0.25, 0.125, null]);

    // 同一个键换读法续传会被拒绝，免得前后两半按不同读法写进同一张表。
    await expect(
      importCsv(db, projectId, runtime, request('percent-read', { 占比: 'fraction' }))
    ).rejects.toThrow('此幂等键已用于不同文件或映射');

    // Agent 走命令行：不带 --percent-plain 被拒；按小数读时 25 是 2500%。
    await writeFile(join(directory, 'rows.csv'), text);
    const cli = (key: string, extra: string[] = [], exitCode = 0) =>
      command(
        ['csv', 'import', tableId, '--file', 'conversation:/rows.csv', '--revision',
          String(runtime.layoutFor(tableId).revision), '--key', key, ...extra],
        undefined,
        exitCode
      );
    expect(await cli('percent-cli-unread', [], 1)).toMatchObject({ code: 'csv_import_failed' });
    expect(await shares()).toEqual([0.25, 0.125, null]);
    await cli('percent-cli', ['--percent-plain', JSON.stringify({ 占比: 'fraction' })]);
    expect(await shares()).toEqual([0.25, 0.125, null, 25, 0.125, null]);
  } finally {
    await p.close();
  }
}, 60000);

it('shows old display-column values in row history the way cells show them and restores them without touching the auto number', async () => {
  const p = await displayFixture();
  try {
    const { db, projectId, tableId, addColumn, addRow, readRow } = p;
    const share = await addColumn({ name: '占比', type: 'percent', settings: { decimalPlaces: 1 } });
    const score = await addColumn({ name: '评分', type: 'rating' });
    const amount = await addColumn({ name: '金额', type: 'currency' });
    const contract = await addColumn({ name: '编号', type: 'autonumber', settings: { prefix: 'HT-', digits: 4 } });
    const { id } = await addRow({ [share]: '25%', [score]: 3, [amount]: 1234.5 });
    const { source } = createBaseRows()(db, projectId);
    const write = async (columnId: string, value: number) =>
      expect(
        await source.writeCell({
          containerId: tableId,
          rowId: id,
          columnId,
          expectedVersion: (await readRow(id)).version,
          value,
        })
      ).toMatchObject({ ok: true });
    await write(share, 0.4);
    await write(score, 5);
    await write(amount, -12);

    const history = await source.readHistory(tableId, id);
    const change = (columnId: string) =>
      history.entries.flatMap(entry => entry.changes ?? []).find(c => c.columnId === columnId);
    // 和格子同一种写法：货币带符号和千分位，百分比按列的小数位；评分是文字，写成 3/5。
    expect(change(share)).toMatchObject({ beforeText: '25.0%', afterText: '40.0%', before: 0.25, restorable: true });
    expect(change(amount)).toMatchObject({ beforeText: '¥1,234.50', afterText: '-¥12.00', before: 1234.5 });
    expect(change(score)).toMatchObject({ beforeText: '3/5', afterText: '5/5', before: 3, restorable: true });

    // 恢复就是按当前版本写回旧值；自动编号不在改动里，号码不动。
    await write(share, 0.25);
    const restored = await readRow(id);
    expect(restored.cells[share]).toBe(0.25);
    expect(restored.cells[contract]).toBe(1);
    expect(restored.presentation?.[contract]?.text).toBe('HT-0001');
  } finally {
    await p.close();
  }
}, 60000);

it('previews and writes the displayed text and restores the full original numbers on undo', async ({ onTestFinished }) => {
  const p = await displayFixture();
  onTestFinished(p.close);
  const { tableId, command, locator, revision, addColumn, addRow, readRow } = p;
  const amount = await addColumn({ name: '金额', type: 'currency' });
  const share = await addColumn({ name: '占比', type: 'percent', settings: { decimalPlaces: 1 } });
  const rating = await addColumn({ name: '评分', type: 'rating', settings: { ratingMax: 10 } });
  const first = await addRow({ [amount]: 1234.5, [share]: 0.25149, [rating]: 0 });
  const second = await addRow({ [amount]: -12, [rating]: 8 });
  for (const [columnId, original, text, other] of [
    [amount, 1234.5, '¥1,234.50', '-¥12.00'],
    [share, 0.25149, '25.1%', null],
    [rating, 0, '0/10', '8/10'],
  ] as const) {
    const preview = await command(['read', 'column-preview', tableId, columnId, 'text']);
    expect(preview).toMatchObject({
      affected: other === null ? 1 : 2, cleared: 0,
      samples: expect.arrayContaining([expect.objectContaining({ from: String(original), to: text })]),
    });
    const { changeId } = z.object({ changeId: z.string() }).parse(
      await command(['structure', 'column-confirm', tableId, columnId, revision(), 'text', '--file', locator], preview)
    );
    expect((await readRow(first.id)).cells[columnId]).toBe(text);
    expect((await readRow(second.id)).cells[columnId]).toBe(other);
    await command(['structure', 'column-undo', tableId, revision(), changeId]);
    expect((await readRow(first.id)).cells[columnId]).toBe(original);
  }
});

it.each([
  { type: 'phone', text: '7'.repeat(201) },
  { type: 'email', text: 'a'.repeat(309) + '@example.org' },
  { type: 'color', text: Array(223).fill('#123456').join(', ') },
])('keeps long text readable after a display-only retype to $type and rejects new oversized writes', async ({ type, text }) => {
  const p = await displayFixture();
  try {
    const { command, tableId, locator, revision } = p;
    await p.addColumn({ name: '标题', type: 'text' });
    const field = await p.addColumn({ name: '资料', type: 'text' });
    const previousText = text + ' ';
    const { id, revision: rowVersion } = await p.addRow({ [field]: previousText });
    await command(['write', 'set', tableId, id, String(rowVersion), field, JSON.stringify(text)]);
    const preview = await command(['read', 'column-preview', tableId, field, type]);
    expect(preview).toMatchObject({ cleared: 0 });
    const { changeId } = z.object({ changeId: z.string() }).parse(
      await command(['structure', 'column-confirm', tableId, field, revision(), type, '--file', locator], preview)
    );
    const current = await p.readRow(id);
    expect(current.cells[field]).toBe(text);
    const runtime = createBaseRows()(p.db, p.projectId);
    const history = await runtime.source.readHistory(tableId, id);
    expect(history.entries.flatMap(entry => entry.changes ?? [])).toContainEqual(
      expect.objectContaining({ columnId: field, beforeText: previousText, afterText: text, restorable: false })
    );
    const csv = await exportCsv(p.db, runtime, tableId);
    expect(csv.text).toContain(text);
    expect(await command(['write', 'set', tableId, id, String(current.version), field, JSON.stringify(text)], undefined, 1))
      .toMatchObject({ code: 'invalid_cell' });
    await command(['structure', 'column-undo', tableId, revision(), changeId]);
    expect((await p.readRow(id)).cells[field]).toBe(text);
  } finally {
    await p.close();
  }
});

it('shows a system-generated number as the source summary of a backlink', async () => {
  const p = await displayFixture();
  try {
    const name = await p.addColumn({ name: '标题', type: 'text' });
    await p.addColumn({ name: '编号', type: 'autonumber', settings: { prefix: 'T-', digits: 3 } });
    const related = await p.addColumn({ name: '关联', type: 'relation', targetTableId: p.tableId });
    const target = await p.addRow({ [name]: '目标' });
    await p.addRow({ [name]: '来源', [related]: { kind: 'relation', targets: [{ kind: 'record', id: target.id }] } });
    expect(await p.command(['read', 'backlinks', p.tableId, target.id])).toMatchObject([
      { source: { rowTitle: '来源', side: { text: 'T-002', color: null } } },
    ]);
  } finally {
    await p.close();
  }
});

it('does not sort by a color column and flags a color sort saved earlier as an invalid view condition', async () => {
  const p = await displayFixture();
  try {
    const { db, projectId, tableId, addColumn, addRow } = p;
    const tint = await addColumn({ name: '色板', type: 'color' });
    await addRow({ [tint]: '#123456' });
    const { source } = createBaseRows()(db, projectId);
    await expect(
      source.count({ containerId: tableId, sorts: [{ columnId: tint, direction: 'asc' }] })
    ).rejects.toThrow('不支持标量排序');

    const view: BaseLayout['views'][number] = {
      id: 'palette',
      name: '配色',
      type: 'grid',
      visibleColumns: [{ columnId: tint }],
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      rowHeight: 36,
      group: null,
    };
    editLayout(db, projectId, tableId, readLayout(db, tableId).revision, { kind: 'add', view });
    const colorSort: typeof view.order = { hasSort: true, sorts: [{ columnId: tint, direction: 'asc' }] };
    expect(() =>
      editLayout(db, projectId, tableId, readLayout(db, tableId).revision, {
        kind: 'update',
        id: view.id,
        patch: { order: colorSort },
      })
    ).toThrow('不支持标量排序');

    // 之前允许颜色排序时保存的视图：不迁移数据，读出来时去掉这条排序并提示失效。
    const stored = z
      .object({ content_json: z.string() })
      .parse(db.prepare('SELECT content_json FROM base_documents WHERE node_id = ?').get(tableId));
    const content = z
      .object({ views: z.array(z.object({ id: z.string() }).passthrough()) })
      .passthrough()
      .parse(JSON.parse(stored.content_json));
    const saved = {
      ...content,
      views: content.views.map(v => (v.id === view.id ? { ...v, order: colorSort } : v)),
    };
    db.prepare('UPDATE base_documents SET content_json = ? WHERE node_id = ?').run(
      JSON.stringify(saved),
      tableId
    );
    expect(readLayout(db, tableId).views.find(v => v.id === view.id)).toMatchObject({
      order: { hasSort: false, sorts: [] },
      invalidReferences: [{ columnId: tint, usage: 'sort' }],
    });
  } finally {
    await p.close();
  }
}, 60000);
