import * as workspaceRuntime from '@plugin/backend/workspaceRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { baseManifest } from '../../../../shared/manifest/basePlugin';
import { createIngestFixture } from './ingestFixture';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('多维表格自动录入规则与批次写入', () => {
  it('校验迁移 v16、manifest 声明、表级联清理与 CLI 帮助/权限计划', async ({ onTestFinished }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    expect(fx.plugin.ownedTables).toEqual(baseManifest.ownedTables);
    expect(
      (fx.plugin.pluginMigrations ?? []).map(({ version, description }) => ({
        version,
        description,
      }))
    ).toEqual(baseManifest.migrations);

    const tables = fx.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(row => z.object({ name: z.string() }).parse(row).name);
    for (const owned of baseManifest.ownedTables) {
      expect(tables).toContain(owned);
    }

    const overviewHelp = String(await fx.cli(['--help']));
    expect(overviewHelp).toContain('ingest rule-save');
    expect(overviewHelp).toContain('ingest commit');
    const ingestHelp = String(await fx.cli(['ingest', '--help']));
    expect(ingestHelp).toContain('ingest preview');
    expect(ingestHelp).toContain('ingest source-unbind');
    const commitHelp = String(await fx.cli(['ingest', 'commit', '--help']));
    expect(commitHelp).toContain('idempotency_conflict');

    // 参数错误返回 exitCode 2 并附带命令用法。
    const badArgs = await fx.cli(['ingest', 'commit', fx.tableId], { expectedExitCode: 2 });
    expect(badArgs).toMatchObject({ ok: false, code: 'invalid_arguments' });
    // 命令名写错时直接列出有哪些，不用再查一次帮助。
    expect(await fx.cli(['ingest', 'rows'], { expectedExitCode: 2 })).toMatchObject({
      code: 'invalid_arguments',
      message:
        '没有 ingest rows 这条命令。ingest 有：rule-save、rule-list、rule-enable、rule-pause、source-pause、source-unbind、preview、commit、batch-get、batch-list。',
    });
    expect(await fx.cli(['rows'], { expectedExitCode: 2 })).toMatchObject({
      message: '没有 rows 这组命令。可用：read、structure、write、csv、task、ingest。',
    });

    // 校验读写权限声明。
    await fx.cli(['ingest', 'rule-list', fx.tableId], { expectedInternalAccess: 'required' });
    await fx.cli(['ingest', 'batch-list', fx.tableId], { expectedInternalAccess: 'required' });

    // 表永久删除时，规则、列锁与回执通过外键级联清理。
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      expectedInternalAccess: 'write',
      input: {
        name: '订单同步',
        sourceId: 'erp',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    fx.db.prepare('DELETE FROM workspace_nodes WHERE id = ?').run(fx.tableId);
    expect(fx.db.prepare('SELECT COUNT(*) AS c FROM base_ingest_rules').get()).toEqual({ c: 0 });
    expect(fx.db.prepare('SELECT COUNT(*) AS c FROM base_ingest_column_locks').get()).toEqual({
      c: 0,
    });
  });

  it('草稿规则支持只读预览且绝不写入，启用前提交被拒且不占批次号', async ({ onTestFinished }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    const saved = await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: 'ERP 订单同步',
        sourceId: 'erp-orders',
        sourceLabel: 'ERP 订单',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额', '备注'],
      },
    });
    expect(saved).toMatchObject({
      name: 'ERP 订单同步',
      sourceId: 'erp-orders',
      sourceLabel: 'ERP 订单',
      mode: 'upsert',
      status: 'draft',
      matchFieldId: fx.fields.code.id,
      writableFieldIds: [fx.fields.code.id, fx.fields.price.id, fx.fields.note.id],
      columns: [
        { fieldId: fx.fields.code.id, locked: true, lockActive: false },
        { fieldId: fx.fields.price.id, locked: true, lockActive: false },
        { fieldId: fx.fields.note.id, locked: true, lockActive: false },
      ],
    });

    const rows = [{ 订单号: 'ORD-001', 金额: 120, 备注: '首单' }];
    const preview = await fx.cli(
      ['ingest', 'preview', fx.tableId, 'ERP 订单同步', '--file', fx.locator],
      { input: rows, expectedInternalAccess: 'required' }
    );
    expect(preview).toMatchObject({
      ruleStatus: 'draft',
      canCommit: false,
      blockedReason: expect.stringContaining('草稿'),
      noData: false,
      totalRows: 1,
      createdCount: 1,
      updatedCount: 0,
      issuesTotal: 0,
    });
    expect(fx.readAllRows()).toHaveLength(0);

    // 草稿提交拒绝，不写记录也不占用 batchId。
    const rejected = await fx.cli(
      ['ingest', 'commit', fx.tableId, 'ERP 订单同步', '--batch', 'b-draft', '--file', fx.locator],
      { input: rows, expectedExitCode: 1 }
    );
    expect(rejected).toMatchObject({ ok: false, code: 'rule_not_enabled', committed: 0 });
    expect(fx.readAllRows()).toHaveLength(0);
    expect(
      await fx.cli(['ingest', 'batch-get', fx.tableId, 'ERP 订单同步', 'b-draft'], {
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'batch_not_found' });

    // 启用后，先前未被占用的批次号可以正常提交。
    const enabled = await fx.cli(['ingest', 'rule-enable', fx.tableId, 'ERP 订单同步']);
    expect(enabled).toMatchObject({
      status: 'enabled',
      columns: [
        { fieldId: fx.fields.code.id, locked: true, lockActive: true },
        { fieldId: fx.fields.price.id, locked: true, lockActive: true },
        { fieldId: fx.fields.note.id, locked: true, lockActive: true },
      ],
    });
    const committed = await fx.cli(
      ['ingest', 'commit', fx.tableId, 'ERP 订单同步', '--batch', 'b-draft', '--file', fx.locator],
      { input: rows }
    );
    expect(committed).toMatchObject({
      batchId: 'b-draft',
      replayed: false,
      committed: 1,
      createdCount: 1,
      updatedCount: 0,
    });
    expect(fx.readAllRows()).toHaveLength(1);
  });

  it('对照原生 upsert：区分省略、显式清空、0/false 与显式无数据，并保留来源关联回执', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    // 未启用规则前，原生 upsert 可写入普通列，且拒绝空数组 []。
    const nativeEmpty = await fx.cli(
      ['write', 'upsert', fx.tableId, '--key', '订单号', '--file', fx.locator],
      { input: [], expectedExitCode: 1 }
    );
    expect(nativeEmpty).toMatchObject({ ok: false, code: 'invalid_input' });

    const nativeFirst = await fx.cli(
      [
        'write',
        'upsert',
        fx.tableId,
        '--key',
        '订单号',
        '--file',
        fx.locator,
        '--idempotency-key',
        'native-k1',
      ],
      {
        input: [{ 订单号: 'ORD-001', 金额: 88, 备注: '原生写入', 启用: true }],
        conversationId: 'conv_a',
      }
    );
    expect(nativeFirst).toMatchObject({ committed: 1, createdCount: 1, updatedCount: 0 });

    // 配置并启用规则。
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '主台账录入',
        sourceId: 'src_ledger',
        sourceLabel: '财务接口',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额', '备注', '启用'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '主台账录入']);

    // 启用后原生 upsert 写入锁定列被拒绝并返回列名和解锁提示。
    const nativeBlocked = await fx.cli(
      ['write', 'upsert', fx.tableId, '--key', '订单号', '--file', fx.locator],
      {
        input: [{ 订单号: 'ORD-001', 金额: 99 }],
        expectedExitCode: 1,
      }
    );
    expect(nativeBlocked).toMatchObject({
      ok: false,
      code: 'source_column_locked',
      issues: expect.arrayContaining([
        expect.objectContaining({ column: '金额' }),
        expect.objectContaining({ column: '订单号' }),
      ]),
    });
    expect(nativeBlocked).toMatchObject({
      message: expect.stringContaining('解锁'),
    });

    // 批次 1：省略备注（保留原值），写入真实 0 和 false。
    const batch1 = await fx.cli(
      ['ingest', 'commit', fx.tableId, '主台账录入', '--batch', 'b-zero', '--file', fx.locator],
      {
        input: { rows: [{ 订单号: 'ORD-001', 金额: 0, 启用: false }] },
        externalSender: { entry: 'linnya_cli', name: 'finance-cron-script' },
      }
    );
    expect(batch1).toMatchObject({
      noData: false,
      committed: 1,
      createdCount: 0,
      updatedCount: 1,
      changedCount: 1,
      unchangedCount: 0,
      replayed: false,
      provenance: {
        sourceId: 'src_ledger',
        sourceLabel: '财务接口',
        ruleName: '主台账录入',
        callerKind: 'run',
        conversationId: 'conv_a',
        externalSender: { entry: 'linnya_cli', name: 'finance-cron-script' },
      },
    });
    const afterZero = fx.readAllRows()[0];
    expect(afterZero.values[fx.fields.price.id]).toBe(0);
    expect(afterZero.values[fx.fields.active.id]).toBe(false);
    expect(afterZero.values[fx.fields.note.id]).toBe('原生写入');

    // 批次 2：显式 null 清空备注和金额，省略启用（保留 false）。
    const batch2 = await fx.cli(
      ['ingest', 'commit', fx.tableId, '主台账录入', '--batch', 'b-clear', '--file', fx.locator],
      { input: [{ 订单号: 'ORD-001', 金额: null, 备注: null }] }
    );
    expect(batch2).toMatchObject({ updatedCount: 1, changedCount: 1 });
    const afterClear = fx.readAllRows()[0];
    expect(afterClear.values[fx.fields.price.id]).toBeUndefined();
    expect(afterClear.values[fx.fields.note.id]).toBeUndefined();
    expect(afterClear.values[fx.fields.active.id]).toBe(false);

    // 批次 3：从空值写回 0，应记为真实变化；再次重复相同 0 则 changedCount 为 0。
    const batch3 = await fx.cli(
      [
        'ingest',
        'commit',
        fx.tableId,
        '主台账录入',
        '--batch',
        'b-back-zero',
        '--file',
        fx.locator,
      ],
      { input: [{ 订单号: 'ORD-001', 金额: 0 }] }
    );
    expect(batch3).toMatchObject({ updatedCount: 1, changedCount: 1, unchangedCount: 0 });
    const batch4 = await fx.cli(
      ['ingest', 'commit', fx.tableId, '主台账录入', '--batch', 'b-noop', '--file', fx.locator],
      { input: [{ 订单号: 'ORD-001', 金额: 0 }] }
    );
    expect(batch4).toMatchObject({ updatedCount: 1, changedCount: 0, unchangedCount: 1 });

    const sources = fx.records.readCellSources(
      fx.tableId,
      [afterClear.id],
      [fx.fields.price.id, fx.fields.active.id]
    );
    expect(sources.get(afterClear.id)?.get(fx.fields.price.id)).toMatchObject({
      kind: 'automation',
      sourceId: 'src_ledger',
      sourceLabel: '财务接口',
      batchId: 'b-back-zero',
    });
    expect(sources.get(afterClear.id)?.get(fx.fields.active.id)).toMatchObject({
      kind: 'automation',
    });

    // 批次 4：显式无数据批次（[] 与 { rows: [] }），而裸空对象 {} 被拒绝。
    expect(
      await fx.cli(
        [
          'ingest',
          'commit',
          fx.tableId,
          '主台账录入',
          '--batch',
          'b-bad-empty',
          '--file',
          fx.locator,
        ],
        { input: {}, expectedExitCode: 1 }
      )
    ).toMatchObject({ ok: false, code: 'invalid_input' });

    const emptyBatch = await fx.cli(
      ['ingest', 'commit', fx.tableId, '主台账录入', '--batch', 'b-empty', '--file', fx.locator],
      { input: { rows: [] } }
    );
    expect(emptyBatch).toMatchObject({
      batchId: 'b-empty',
      noData: true,
      totalRows: 0,
      committed: 0,
      createdCount: 0,
      updatedCount: 0,
      changedCount: 0,
      receipts: [],
      replayed: false,
    });
    // 跨对话原样重放无数据批次返回原回执；换内容复用同批次号拒绝。
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '主台账录入', '--batch', 'b-empty', '--file', fx.locator],
        { input: [], conversationId: 'conv_other' }
      )
    ).toMatchObject({ batchId: 'b-empty', noData: true, replayed: true });
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '主台账录入', '--batch', 'b-empty', '--file', fx.locator],
        {
          input: [{ 订单号: 'ORD-999', 金额: 1 }],
          conversationId: 'conv_other',
          expectedExitCode: 1,
        }
      )
    ).toMatchObject({ ok: false, code: 'idempotency_conflict' });
  });

  it('支持仅新增、仅更新、匹配列只读多来源复用，并拦截同一列多写入来源', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    // 来源 A：upsert 拥有订单号和金额。
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '订单主档',
        sourceId: 'src_orders',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '订单主档']);

    // 来源 B 尝试也将“金额”纳入可写列 -> 拒绝。
    expect(
      await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
        input: {
          name: '冲突规则',
          sourceId: 'src_warehouse',
          mode: 'update_only',
          matchField: '订单号',
          writableFields: ['金额', '仓库状态'],
        },
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'column_source_conflict', fieldId: fx.fields.price.id });

    // 来源 B：update_only 以“订单号”作只读匹配列，只写“仓库状态” -> 允许复用匹配列！
    const ruleB = await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '仓库回传',
        sourceId: 'src_warehouse',
        mode: 'update_only',
        matchField: '订单号',
        writableFields: ['仓库状态'],
      },
    });
    expect(ruleB).toMatchObject({
      matchFieldId: fx.fields.code.id,
      matchReadOnly: true,
      writableFieldIds: [fx.fields.extra.id],
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '仓库回传']);

    // 先由来源 A 写入 ORD-100。
    await fx.cli(
      ['ingest', 'commit', fx.tableId, '订单主档', '--batch', 'a-1', '--file', fx.locator],
      { input: [{ 订单号: 'ORD-100', 金额: 300 }] }
    );

    // 来源 B 更新已存在的 ORD-100 成功，且不会触碰订单号。
    const b1 = await fx.cli(
      ['ingest', 'commit', fx.tableId, '仓库回传', '--batch', 'b-1', '--file', fx.locator],
      { input: [{ 订单号: 'ORD-100', 仓库状态: '已出库' }] }
    );
    expect(b1).toMatchObject({ committed: 1, createdCount: 0, updatedCount: 1, changedCount: 1 });
    expect(fx.readAllRows()[0].values[fx.fields.extra.id]).toBe('已出库');

    // 来源 B 对不存在的订单号执行 update_only -> 拒绝 record_not_found。
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '仓库回传', '--batch', 'b-miss', '--file', fx.locator],
        { input: [{ 订单号: 'ORD-404', 仓库状态: '已出库' }], expectedExitCode: 1 }
      )
    ).toMatchObject({ ok: false, code: 'record_not_found', committed: 0 });

    // 同来源 A 再建一条仅新增规则（带匹配列），对已存在 ORD-100 拒绝，对新 ORD-200 成功。
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '订单仅新增',
        sourceId: 'src_orders',
        mode: 'insert_only',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '订单仅新增']);
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '订单仅新增', '--batch', 'ins-dup', '--file', fx.locator],
        { input: [{ 订单号: 'ORD-100', 金额: 1 }], expectedExitCode: 1 }
      )
    ).toMatchObject({ ok: false, code: 'record_already_exists', committed: 0 });
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '订单仅新增', '--batch', 'ins-ok', '--file', fx.locator],
        { input: [{ 订单号: 'ORD-200', 金额: 500 }] }
      )
    ).toMatchObject({ committed: 1, createdCount: 1, updatedCount: 0 });
  });

  it('同表的同一来源共用显示名，改名不重写历史回执', async ({ onTestFinished }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);
    const save = (name: string, sourceLabel?: string) =>
      fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
        input: {
          name, sourceId: 'orders', sourceLabel, mode: 'upsert', matchField: '订单号',
          writableFields: ['订单号', '金额'],
        },
      });
    await save('每日订单', '订单系统');
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '每日订单']);
    await fx.cli(['ingest', 'commit', fx.tableId, '每日订单', '--batch', 'order-1', '--file', fx.locator], {
      input: [{ 订单号: '001', 金额: 10 }],
    });
    expect(await save('订单更正')).toMatchObject({ sourceLabel: '订单系统' });
    await save('手工补录', '销售系统');
    const renamed = { sourceLabel: '销售系统' };
    expect(await fx.cli(['ingest', 'rule-list', fx.tableId])).toMatchObject({
      rules: [renamed, renamed, renamed],
      columnLocks: [renamed, renamed],
    });
    expect(await fx.cli(['ingest', 'batch-get', fx.tableId, '每日订单', 'order-1'])).toMatchObject({
      provenance: { sourceLabel: '订单系统' },
    });
  });

  it('没有改动记录的批次单独通知已打开的表格，重放和被拒的批次不通知', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '每日订单',
        sourceId: 'orders',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '每日订单']);
    const publish = vi.mocked(workspaceRuntime.publishWorkspaceDocumentUpdated);
    const commit = async (batch: string, input: unknown, expectedExitCode = 0) => {
      publish.mockClear();
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '每日订单', '--batch', batch, '--file', fx.locator],
        { input, expectedExitCode }
      );
      return publish.mock.calls.map(([event]) => event.documentId);
    };
    const rows = [{ 订单号: '001', 金额: 10 }];

    // 新增和改动了记录时，由记录写入负责通知，这里不重复。
    expect(await commit('order-1', rows)).toEqual([]);
    expect(await commit('order-2', rows)).toEqual([fx.tableId]);
    expect(await commit('order-3', [])).toEqual([fx.tableId]);
    expect(await commit('order-4', [{ 订单号: '001', 金额: 11 }])).toEqual([]);
    expect(await commit('order-2', rows)).toEqual([]);
    expect(await commit('order-5', [{ 订单号: '001', 金额: '不是数字' }], 1)).toEqual([]);
  });

  it('混合失败原子回滚、越界拦截、跨对话原样重放、改内容拒绝与新批次提交', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '严格同步',
        sourceId: 'src_strict',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '严格同步']);

    // 混合失败 1：第 1 行合法，第 2 行越界写入“人工批注” -> 整批回滚且不占批次号。
    const outOfBounds = await fx.cli(
      ['ingest', 'commit', fx.tableId, '严格同步', '--batch', 'mix-1', '--file', fx.locator],
      {
        input: [
          { 订单号: 'ORD-1', 金额: 10 },
          { 订单号: 'ORD-2', 金额: 20, 人工批注: '越界字段' },
        ],
        expectedExitCode: 1,
      }
    );
    expect(outOfBounds).toMatchObject({
      ok: false,
      code: 'column_not_allowed',
      committed: 0,
      failedIndex: 1,
      fieldId: fx.fields.manual.id,
    });
    expect(fx.readAllRows()).toHaveLength(0);

    // 混合失败 2：第 1 行合法，第 2 行金额非法 -> 整批回滚。
    const badType = await fx.cli(
      ['ingest', 'commit', fx.tableId, '严格同步', '--batch', 'mix-1', '--file', fx.locator],
      {
        input: [
          { 订单号: 'ORD-1', 金额: 10 },
          { 订单号: 'ORD-2', 金额: '不是数字' },
        ],
        expectedExitCode: 1,
      }
    );
    expect(badType).toMatchObject({
      ok: false,
      code: 'invalid_cell',
      committed: 0,
      failedIndex: 1,
    });
    expect(fx.readAllRows()).toHaveLength(0);

    // 修正后使用同一个批次号 mix-1 在对话 A 提交成功。
    const validRows = [
      { 订单号: 'ORD-1', 金额: 10 },
      { 订单号: 'ORD-2', 金额: 20 },
    ];
    const committed = z
      .object({
        committedAt: z.number(),
        replayed: z.boolean(),
        receipts: z.array(z.object({ id: z.string(), revision: z.number(), op: z.string() })),
        provenance: z.object({ conversationId: z.string().nullable() }),
      })
      .parse(
        await fx.cli(
          ['ingest', 'commit', fx.tableId, '严格同步', '--batch', 'mix-1', '--file', fx.locator],
          { input: validRows, conversationId: 'conv_A', agentRunId: 'run_A' }
        )
      );
    expect(committed.replayed).toBe(false);
    expect(committed.provenance.conversationId).toBe('conv_A');
    expect(fx.readAllRows()).toHaveLength(2);

    // 跨对话 B 原样重发（即使 JSON 键顺序不同）-> 返回原回执且不重复写入。
    const replayed = await fx.cli(
      ['ingest', 'commit', fx.tableId, '严格同步', '--batch', 'mix-1', '--file', fx.locator],
      {
        input: [
          { 金额: 10, 订单号: 'ORD-1' },
          { 金额: 20, 订单号: 'ORD-2' },
        ],
        conversationId: 'conv_B',
        agentRunId: 'run_B',
      }
    );
    expect(replayed).toMatchObject({
      replayed: true,
      committedAt: committed.committedAt,
      receipts: committed.receipts,
      provenance: { conversationId: 'conv_A' },
    });
    expect(fx.readAllRows()).toHaveLength(2);

    // 改内容复用 mix-1 -> 拒绝 idempotency_conflict。
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '严格同步', '--batch', 'mix-1', '--file', fx.locator],
        {
          input: [
            { 订单号: 'ORD-1', 金额: 10 },
            { 订单号: 'ORD-2', 金额: 21 },
          ],
          conversationId: 'conv_B',
          expectedExitCode: 1,
        }
      )
    ).toMatchObject({ ok: false, code: 'idempotency_conflict', committed: 0 });

    // 新批次号 mix-2 更新 ORD-2 并新增 ORD-3。
    const nextBatch = await fx.cli(
      ['ingest', 'commit', fx.tableId, '严格同步', '--batch', 'mix-2', '--file', fx.locator],
      {
        input: [
          { 订单号: 'ORD-2', 金额: 25 },
          { 订单号: 'ORD-3', 金额: 30 },
        ],
        conversationId: 'conv_B',
      }
    );
    expect(nextBatch).toMatchObject({
      replayed: false,
      committed: 2,
      createdCount: 1,
      updatedCount: 1,
      changedCount: 1,
    });
    expect(fx.readAllRows()).toHaveLength(3);

    // 查询单个回执与批次列表。
    const fetched = await fx.cli(['ingest', 'batch-get', fx.tableId, '严格同步', 'mix-1'], {
      expectedInternalAccess: 'required',
    });
    expect(fetched).toMatchObject({ batchId: 'mix-1', committedAt: committed.committedAt });
    const listed = z.object({ batches: z.array(z.object({ batchId: z.string() })) }).parse(
      await fx.cli(['ingest', 'batch-list', fx.tableId, '--rule', '严格同步'], {
        expectedInternalAccess: 'required',
      })
    );
    expect(listed.batches.map(b => b.batchId)).toEqual(expect.arrayContaining(['mix-1', 'mix-2']));
  });

  it('数据写入与回执同事务：中途写入失败时整批记录与回执全部回滚', async ({ onTestFinished }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '事务测试',
        sourceId: 'src_tx',
        mode: 'insert_only',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '事务测试']);

    const origWriteBatch = fx.records.writeBatch.bind(fx.records);
    vi.spyOn(fx.records, 'writeBatch').mockImplementationOnce(() => ({
      kind: 'rejected',
      changeIndex: 1,
      failure: { kind: 'invalid_cell', fieldId: fx.fields.price.id },
    }));

    const failed = await fx.cli(
      ['ingest', 'commit', fx.tableId, '事务测试', '--batch', 'tx-1', '--file', fx.locator],
      {
        input: [
          { 订单号: 'ORD-A', 金额: 1 },
          { 订单号: 'ORD-B', 金额: 2 },
        ],
        expectedExitCode: 1,
      }
    );
    expect(failed).toMatchObject({ ok: false, code: 'invalid_cell', committed: 0 });
    expect(fx.readAllRows()).toHaveLength(0);
    expect(
      await fx.cli(['ingest', 'batch-get', fx.tableId, '事务测试', 'tx-1'], {
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'batch_not_found' });

    // 恢复正常 writeBatch 后原批次号可提交。
    vi.spyOn(fx.records, 'writeBatch').mockImplementation(origWriteBatch);
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '事务测试', '--batch', 'tx-1', '--file', fx.locator],
        { input: [{ 订单号: 'ORD-A', 金额: 1 }] }
      )
    ).toMatchObject({ committed: 1, createdCount: 1 });
  });
});
