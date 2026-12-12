import { expect, it, vi } from 'vitest';
import type { BaseRowWindow } from '../../shared';
import { createMemoryRowWindowSource } from './memoryRowWindowSource';

it('projects a delayed block at the end of a million-row table and continues by cursor', async () => {
  vi.useFakeTimers();
  try {
    const { source, containerId } = createMemoryRowWindowSource({
      rows: 1000000,
      columns: 100,
      delayMs: 12,
    });
    const query = { containerId, sorts: [], columnIds: ['c99'] };
    const arrived = vi.fn<(page: BaseRowWindow) => BaseRowWindow>(page => page);
    const page = source
      .readWindow({ ...query, window: { kind: 'range', start: 999997, limit: 2 } })
      .then(arrived);
    await vi.advanceTimersByTimeAsync(11);
    expect(arrived).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const first = await page;
    if (!first.nextCursor) throw new Error('缺少续页游标');
    expect(first).toMatchObject({
      start: 999997,
      rows: [{ rowId: 'r999997' }, { rowId: 'r999998' }],
    });
    expect(Object.keys(first.rows[0].cells)).toEqual(['c99']);
    const tail = source.readWindow({
      ...query,
      window: { kind: 'cursor', after: first.nextCursor, limit: 2 },
    });
    await vi.advanceTimersByTimeAsync(12);
    expect(await tail).toMatchObject({
      start: 999999,
      rows: [{ rowId: 'r999999' }],
      nextCursor: null,
    });
    expect(await source.count(query)).toBe(1000000);
    expect(await source.locate(query, 'r999999')).toBe(999999);
  } finally {
    vi.useRealTimers();
  }
});

it('reorders by edited values, returns the new version and rejects a stale write without notifying', async () => {
  const { source, containerId } = createMemoryRowWindowSource({ rows: 5, columns: 2, delayMs: 0 });
  const query = { containerId, sorts: [{ columnId: 'c1', direction: 'desc' }] } as const;
  const read = () =>
    source.readWindow({
      ...query,
      columnIds: ['c0', 'c1'],
      window: { kind: 'range', start: 0, limit: 2 },
    });
  const changed = vi.fn();
  const unsubscribe = source.subscribe(containerId, changed);
  expect((await read()).rows[0].rowId).toBe('r4');
  const edit = { containerId, rowId: 'r1', columnId: 'c1', value: 700, expectedVersion: 1 };
  expect(await source.writeCell(edit)).toMatchObject({ ok: true, result: { version: 2 } });
  expect((await read()).rows[0]).toEqual({
    rowId: 'r1',
    version: 2,
    cells: { c0: '资料 2', c1: 700 },
  });
  expect(await source.locate(query, 'r1')).toBe(0);
  expect(await source.writeCell(edit)).toMatchObject({ ok: false, code: 'version_conflict' });
  expect(changed).toHaveBeenCalledExactlyOnceWith({ containerId, rowId: 'r1', version: 2 });
  unsubscribe();
  expect(await source.writeCell({ ...edit, expectedVersion: 2, value: null })).toMatchObject({
    ok: true,
  });
  expect((await read()).rows[0].rowId).toBe('r4');
  expect(changed).toHaveBeenCalledTimes(1);
});

it('continues at the next filtered offset after an edit removes the anchor row', async () => {
  const { source, containerId } = createMemoryRowWindowSource({
    rows: 100,
    columns: 3,
    delayMs: 0,
  });
  const query = {
    containerId,
    sorts: [],
    columnIds: ['c2'],
    filter: { match: 'all', conditions: [{ field: 'c2', op: 'eq', value: '分组 2' }] },
  } as const;
  const first = await source.readWindow({
    ...query,
    window: { kind: 'range', start: 0, limit: 2 },
  });
  if (!first.nextCursor) throw new Error('缺少续页游标');
  expect(first.rows.map(r => r.rowId)).toEqual(['r0', 'r17']);
  expect(
    await source.writeCell({
      containerId,
      rowId: 'r17',
      columnId: 'c2',
      expectedVersion: 1,
      value: '分组 1',
    })
  ).toMatchObject({ ok: true });
  const next = await source.readWindow({
    ...query,
    window: { kind: 'cursor', after: first.nextCursor, limit: 2 },
  });
  expect(next.rows.map(r => r.rowId)).toEqual(['r51', 'r68']);
});
