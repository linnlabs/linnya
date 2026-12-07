import { expect, it, vi } from 'vitest';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import type { BaseRowQuery } from '../base/src/shared/definitions/rowWindow';
import { baseProject } from './fixtures/baseProject';
import { createBaseRendererRowSource } from '../base/src/renderer/features/rowWindowTransport';
import * as push from '@plugin/backend/pluginRendererPush';

const handlers = new Map<string, BackendPluginIpcHandler>();
const listeners = new Set<(payload: unknown) => void>();
vi.mock('@plugin/renderer/pluginIpcClient', () => ({
  invokeRendererPluginIpc: async (_plugin: string, channel: string, msg: unknown) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error('未登记的 IPC');
    return { success: true, data: await handler({}, msg) };
  },
}));
vi.mock('@plugin/renderer/pluginPushClient', () => ({
  onRendererPluginPush: (_plugin: string, _channel: string, listen: (payload: unknown) => void) => {
    listeners.add(listen);
    return () => listeners.delete(listen);
  },
}));

it('reads a sorted filtered window through renderer IPC, relocates stale cursors and publishes only committed edits', async () => {
  const p = await baseProject();
  try {
    const { records, tableId } = p;
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handler) =>
      handlers.set(channel, handler)
    );
    vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(
      (_id, _channel, payload) => {
        for (const listen of listeners) listen(payload);
      }
    );
    const writes = records.writeBatch(
      [1, 5, 2, 8, 4].map(n => ({
        kind: 'create',
        containerId: tableId,
        expectedRevision: 0,
        positionKey: String(n),
        cells: { price: { value: n }, stage: { value: n === 8 ? null : 'open' } },
      }))
    );
    if (writes.kind !== 'written') throw new Error(writes.failure.kind);
    const source = createBaseRendererRowSource();
    const query: BaseRowQuery = {
      containerId: tableId,
      sorts: [{ columnId: 'price', direction: 'desc' }],
      filter: { match: 'all', conditions: [{ op: 'eq', field: 'stage', value: 'open' }] },
    };
    const read = vi.spyOn(records, 'readWindow'),
      locate = vi.spyOn(records, 'locate');
    const page = await source.readWindow({
      ...query,
      columnIds: ['price', 'vendor'],
      window: { kind: 'range', start: 0, limit: 2 },
    });
    expect(page.rows.map(r => r.cells)).toEqual([
      { price: 5, vendor: null },
      { price: 4, vendor: null },
    ]);
    expect(locate).toHaveBeenCalledWith(expect.objectContaining({ containerId: tableId }), 0);
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        fieldIds: ['price', 'vendor'],
        start: expect.objectContaining({ kind: 'at' }),
      })
    );
    expect(await source.count(query)).toBe(4);
    const readWholeRow = vi.spyOn(records, 'read');
    expect(await source.locate(query, writes.receipts[3].id)).toBeNull();
    expect(await source.locate(query, writes.receipts[0].id)).toBe(3);
    expect(readWholeRow).not.toHaveBeenCalled();
    const listen = vi.fn(),
      stop = source.subscribe(tableId, listen),
      other = vi.fn(),
      stopOther = source.subscribe(p.otherId, other);
    const edit = {
      containerId: tableId,
      rowId: writes.receipts[0].id,
      columnId: 'price',
      expectedVersion: 1,
      value: 7,
    };
    expect((await source.writeCell(edit)).ok).toBe(true);
    expect(await source.writeCell(edit)).toMatchObject({ ok: false, code: 'version_conflict' });
    expect(await source.writeCell({ ...edit, containerId: p.otherId })).toMatchObject({
      ok: false,
      code: 'not_found',
    });
    expect(listen).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    stop();
    stopOther();
    if (!page.nextCursor) throw new Error('缺少游标');
    const next = await source.readWindow({
      ...query,
      columnIds: ['price'],
      window: { kind: 'cursor', after: page.nextCursor, limit: 2 },
    });
    expect(locate).toHaveBeenCalledWith(expect.anything(), 2);
    expect(next.rows.map(r => r.cells)).toEqual([{ price: 4 }, { price: 2 }]);
    expect(next.nextCursor).toBeNull();
    await expect(
      source.readWindow({
        ...query,
        filter: undefined,
        columnIds: [],
        window: { kind: 'cursor', after: page.nextCursor, limit: 1 },
      })
    ).rejects.toThrow('不属于');
    expect((await source.writeCell({ ...edit, expectedVersion: 2, value: 9 })).ok).toBe(true);
    expect(listen).toHaveBeenCalledTimes(1);
    await expect(
      source.count({
        ...query,
        filter: { match: 'all', conditions: [{ field: 'price', op: 'gt', value: 0 }] },
      })
    ).rejects.toThrow('等值');
  } finally {
    handlers.clear();
    listeners.clear();
    vi.restoreAllMocks();
    p.close();
  }
});
