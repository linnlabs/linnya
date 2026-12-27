import * as workspaceRuntime from '@plugin/backend/workspaceRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ingestChannel } from '../../shared/features/ingest/messages';
import { rowInvoke } from '../../shared/features/rowWindow/messages';
import { createIngestFixture } from '../features/ingest/__tests__/ingestFixture';

afterEach(() => {
  vi.restoreAllMocks();
});

type RegisteredHandler = (event: unknown, payload: unknown) => unknown;

function registerBaseIpc(fx: Awaited<ReturnType<typeof createIngestFixture>>) {
  const handlers = new Map<string, RegisteredHandler>();
  const ipc = fx.plugin.ipc;
  if (!ipc) throw new Error('base 插件应注册 IPC 通道');
  const manager = { getServices: () => ({ databaseService: { getDb: () => fx.db } }) };
  ipc.register(manager, (_pluginId, channel, handler) => {
    handlers.set(channel, handler);
  });

  async function invoke(channel: string, payload: unknown): Promise<unknown> {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`未注册通道：${channel}`);
    const reply = await handler({}, payload);
    return z.object({ success: z.literal(true), data: z.unknown() }).parse(reply).data;
  }

  return {
    channels: ipc.channels,
    rows: (payload: unknown) => invoke(rowInvoke, payload),
    ingest: (payload: unknown) => invoke(ingestChannel, payload),
  };
}

describe('Base 数据接入与列锁插件 IPC 集成', () => {
  it('命令行和界面修改规则都通知已打开的表格一次，被拒绝的操作不通知', async ({ onTestFinished }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);
    const ipc = registerBaseIpc(fx);
    const notifySpy = vi.mocked(workspaceRuntime.publishWorkspaceDocumentUpdated);
    async function notifications(action: () => Promise<unknown>) {
      notifySpy.mockClear();
      await action();
      return notifySpy.mock.calls.map(([event]) => event.documentId);
    }
    const cli = (...argv: string[]) => fx.cli(['ingest', ...argv]);
    expect(
      await notifications(() =>
        fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
          input: { name: '入库', sourceId: 'wms', mode: 'insert_only', writableFields: ['订单号'] },
        })
      )
    ).toEqual([fx.tableId]);
    expect(await notifications(() => cli('rule-enable', fx.tableId, '入库'))).toEqual([fx.tableId]);
    expect(await notifications(() => cli('rule-pause', fx.tableId, '入库'))).toEqual([fx.tableId]);
    expect(await notifications(() => cli('source-pause', fx.tableId, 'wms'))).toEqual([fx.tableId]);
    expect(
      await notifications(() =>
        fx.cli(['ingest', 'source-unbind', fx.tableId, 'wms'], { expectedExitCode: 77 })
      )
    ).toEqual([]);
    expect(
      await notifications(() =>
        ipc.ingest({ op: 'unbindSource', containerId: fx.tableId, sourceId: 'wms' })
      )
    ).toEqual([fx.tableId]);
  });

  it('在 layout 通道投影真实 ingestSource，并通过 base:ingest 与 columnChange 完成完整读写闭环', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);
    const ipc = registerBaseIpc(fx);
    const notifySpy = vi.mocked(workspaceRuntime.publishWorkspaceDocumentUpdated);

    expect(ipc.channels).toContain(ingestChannel);

    // 1) 无来源表：layout 不带 ingestSource，base:ingest 返回空列表。
    const emptyLayout = z
      .object({
        revision: z.number(),
        columns: z.array(
          z.object({
            columnId: z.string(),
            ingestSource: z.unknown().optional(),
          })
        ),
      })
      .parse(await ipc.rows({ op: 'layout', request: { containerId: fx.tableId } }));
    expect(emptyLayout.columns.every(col => col.ingestSource === undefined)).toBe(true);

    expect(
      await ipc.ingest({ op: 'listRules', containerId: fx.tableId, includeUnbound: true })
    ).toEqual({
      ok: true,
      result: { tableId: fx.tableId, rules: [], columnLocks: [] },
    });
    expect(await ipc.ingest({ op: 'listBatches', containerId: fx.tableId })).toEqual({
      ok: true,
      result: { tableId: fx.tableId, batches: [] },
    });

    // 2) 保存草稿规则：草稿规则不激活列锁，但 layout 已投影 sourceId 与 locked=true, active=false。
    const saved = z
      .object({ ruleId: z.string() })
      .parse(
        await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
          input: {
            name: '仓库价格同步',
            sourceId: 'src_wms',
            sourceLabel: '仓库同步',
            mode: 'upsert',
            matchField: '订单号',
            writableFields: ['订单号', '金额'],
          },
        })
      );

    const draftLayout = z
      .object({
        columns: z.array(
          z.object({
            columnId: z.string(),
            ingestSource: z
              .object({
                sourceId: z.string(),
                sourceLabel: z.string().optional(),
                locked: z.boolean(),
                active: z.boolean(),
              })
              .optional(),
          })
        ),
      })
      .parse(await ipc.rows({ op: 'layout', request: { containerId: fx.tableId } }));
    expect(draftLayout.columns.find(c => c.columnId === fx.fields.price.id)?.ingestSource).toEqual({
      sourceId: 'src_wms',
      sourceLabel: '仓库同步',
      locked: true,
      active: false,
    });
    expect(
      draftLayout.columns.find(c => c.columnId === fx.fields.manual.id)?.ingestSource
    ).toBeUndefined();

    // 草稿规则暂停会返回真实业务错误。
    expect(
      await ipc.ingest({ op: 'pauseRule', containerId: fx.tableId, ruleKey: saved.ruleId })
    ).toMatchObject({ ok: false, code: 'invalid_rule_state' });

    // 3) 经 base:ingest 启用规则：通知文档更新，且 layout 中 active 变为 true。
    notifySpy.mockClear();
    const enabledReply = await ipc.ingest({
      op: 'enableRule',
      containerId: fx.tableId,
      ruleKey: saved.ruleId,
    });
    expect(enabledReply).toMatchObject({
      ok: true,
      result: { ruleId: saved.ruleId, status: 'enabled', sourceId: 'src_wms' },
    });
    expect(notifySpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: fx.projectId, documentId: fx.tableId })
    );

    const activeLayout = z
      .object({
        revision: z.number(),
        columns: z.array(
          z.object({
            columnId: z.string(),
            tagId: z.string().optional(),
            ingestSource: z
              .object({
                sourceId: z.string(),
                sourceLabel: z.string().optional(),
                locked: z.boolean(),
                active: z.boolean(),
              })
              .optional(),
          })
        ),
      })
      .parse(await ipc.rows({ op: 'layout', request: { containerId: fx.tableId } }));
    const priceCol = activeLayout.columns.find(c => c.columnId === fx.fields.price.id);
    expect(priceCol?.ingestSource).toEqual({
      sourceId: 'src_wms',
      sourceLabel: '仓库同步',
      locked: true,
      active: true,
    });

    // 4) 提交一批真实录入后，listBatches 返回真实批次，且 writeCells 粘贴锁定列返回真实 source_column_locked 错误。
    const committed = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await fx.cli(
          ['ingest', 'commit', fx.tableId, saved.ruleId, '--batch', 'b-001', '--file', fx.locator],
          { input: [{ 订单号: 'ORD-1', 金额: 120 }] }
        )
      );
    const batchesReply = await ipc.ingest({
      op: 'listBatches',
      containerId: fx.tableId,
      limit: 10,
    });
    expect(batchesReply).toMatchObject({
      ok: true,
      result: {
        tableId: fx.tableId,
        batches: [
          expect.objectContaining({
            batchId: 'b-001',
            createdCount: 1,
            provenance: expect.objectContaining({ sourceId: 'src_wms', ruleId: saved.ruleId }),
          }),
        ],
      },
    });

    const pasteLocked = await fx.asUserAsync(() =>
      ipc.rows({
        op: 'writeCells',
        request: {
          containerId: fx.tableId,
          cells: [
            {
              rowId: committed.receipts[0].id,
              columnId: fx.fields.price.id,
              expectedVersion: committed.receipts[0].revision,
              value: 999,
            },
          ],
        },
      })
    );
    expect(pasteLocked).toMatchObject({
      ok: false,
      code: 'source_column_locked',
      message: expect.stringContaining('金额'),
      cells: [{ rowId: committed.receipts[0].id, columnId: fx.fields.price.id, code: 'source_column_locked' }],
    });

    // 5) 通过 columnChange(ingestLock) 解锁后，layout 仍保留 ingestSource 且 locked/active 为 false。
    const unlockReply = await ipc.rows({
      op: 'columnChange',
      request: {
        kind: 'ingestLock',
        containerId: fx.tableId,
        columnId: fx.fields.price.id,
        tagId: priceCol?.tagId,
        locked: false,
        expectedLayoutRevision: activeLayout.revision,
      },
    });
    expect(unlockReply).toMatchObject({
      ok: true,
      result: { columnId: fx.fields.price.id, locked: false },
    });

    const unlockedLayout = z
      .object({
        columns: z.array(
          z.object({
            columnId: z.string(),
            ingestSource: z
              .object({
                sourceId: z.string(),
                sourceLabel: z.string().optional(),
                locked: z.boolean(),
                active: z.boolean(),
              })
              .optional(),
          })
        ),
      })
      .parse(await ipc.rows({ op: 'layout', request: { containerId: fx.tableId } }));
    expect(
      unlockedLayout.columns.find(c => c.columnId === fx.fields.price.id)?.ingestSource
    ).toEqual({
      sourceId: 'src_wms',
      sourceLabel: '仓库同步',
      locked: false,
      active: false,
    });

    // 6) 暂停来源与解绑来源：解绑后释放所有列归属，批次记录仍保留。
    const pauseSourceReply = await ipc.ingest({
      op: 'pauseSource',
      containerId: fx.tableId,
      sourceId: 'src_wms',
    });
    expect(pauseSourceReply).toMatchObject({
      ok: true,
      result: { sourceId: 'src_wms', pausedRuleIds: [saved.ruleId] },
    });

    const unbindReply = await ipc.ingest({
      op: 'unbindSource',
      containerId: fx.tableId,
      sourceId: 'src_wms',
    });
    expect(unbindReply).toMatchObject({
      ok: true,
      result: {
        sourceId: 'src_wms',
        unboundRuleIds: [saved.ruleId],
        releasedFieldIds: expect.arrayContaining([fx.fields.code.id, fx.fields.price.id]),
      },
    });

    const unboundLayout = z
      .object({
        columns: z.array(
          z.object({
            columnId: z.string(),
            ingestSource: z.unknown().optional(),
          })
        ),
      })
      .parse(await ipc.rows({ op: 'layout', request: { containerId: fx.tableId } }));
    expect(unboundLayout.columns.every(col => col.ingestSource === undefined)).toBe(true);

    // 历史批次在解绑后依然可读；重复解绑返回 source_not_found。
    expect(
      await ipc.ingest({ op: 'listBatches', containerId: fx.tableId, limit: 10 })
    ).toMatchObject({
      ok: true,
      result: { batches: [expect.objectContaining({ batchId: 'b-001' })] },
    });
    expect(
      await ipc.ingest({ op: 'unbindSource', containerId: fx.tableId, sourceId: 'src_wms' })
    ).toMatchObject({ ok: false, code: 'source_not_found' });
  });
});
