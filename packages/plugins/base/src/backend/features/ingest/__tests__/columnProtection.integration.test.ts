import assert from 'node:assert/strict';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { readLayout } from '../../baseDocument/content';
import { changeColumn } from '../../columnManagement/manageColumns';
import { importCsv, previewCsv } from '../../csv/importView';
import { duplicateRow } from '../../gridOperations/duplicateRow';
import { pasteCells } from '../../gridOperations/paste';
import { editGridRows } from '../../gridOperations/rowEdits';
import { unbindIngestSource } from '../rules';
import { createIngestFixture } from './ingestFixture';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('自动录入列的修改锁定与已有权限', () => {
  it('尊重用户和 Agent 来源列锁定，支持 UI 解锁、规则停用/暂停与来源解绑', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '价格同步',
        sourceId: 'src_price',
        sourceLabel: '价格中心',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '价格同步']);

    const seeded = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await fx.cli(
          ['ingest', 'commit', fx.tableId, '价格同步', '--batch', 'seed-1', '--file', fx.locator],
          { input: [{ 订单号: 'SKU-1', 金额: 50 }] }
        )
      );
    const rowId = seeded.receipts[0].id;
    const rowRev = seeded.receipts[0].revision;

    // read structure 投影 ingestSource 与 sourceLockedColumns。
    const structure = await fx.cli(['read', 'structure', fx.tableId]);
    expect(structure).toMatchObject({
      sourceLockedColumns: expect.arrayContaining([
        {
          columnId: fx.fields.price.id,
          label: '金额',
          sourceId: 'src_price',
          sourceLabel: '价格中心',
        },
      ]),
    });

    // 1) 普通用户 UI 直接改格被锁拒绝，并返回列名及解锁提示。
    const userRuntime = fx.rowsFor(fx.db, fx.projectId, true);
    const userWrite = await fx.asUserAsync(() =>
      userRuntime.source.writeCell({
        containerId: fx.tableId,
        rowId,
        columnId: fx.fields.price.id,
        expectedVersion: rowRev,
        value: 99,
      })
    );
    expect(userWrite).toMatchObject({
      ok: false,
      code: 'source_column_locked',
      message: expect.stringContaining('金额'),
    });
    expect(userWrite).toMatchObject({ message: expect.stringContaining('价格中心') });

    // 2) 用户 UI 粘贴、带值新建行、CSV 预览均受来源锁保护；空白新建行与未锁定列照常允许。
    const paste = fx.asUser(() =>
      pasteCells(fx.db, userRuntime, fx.tableId, [
        { rowId, columnId: fx.fields.price.id, expectedVersion: rowRev, value: 99 },
      ])
    );
    expect(paste).toMatchObject({ ok: false, code: 'source_column_locked' });

    const addLocked = fx.asUser(() =>
      editGridRows(fx.db, userRuntime, {
        op: 'appendRow',
        request: { containerId: fx.tableId, cells: { [fx.fields.price.id]: 12 } },
      })
    );
    expect(addLocked).toMatchObject({ ok: false, code: 'source_column_locked' });

    const addUnlocked = fx.asUser(() =>
      editGridRows(fx.db, userRuntime, {
        op: 'appendRow',
        request: { containerId: fx.tableId, cells: { [fx.fields.manual.id]: '人工行' } },
      })
    );
    expect(addUnlocked).toMatchObject({ ok: true });

    const csvUserPreview = fx.asUser(() =>
      previewCsv(fx.db, fx.projectId, userRuntime, fx.tableId, '订单号,金额\nSKU-2,66')
    );
    expect(csvUserPreview.issues[0]).toMatchObject({
      code: 'source_column_locked',
      column: '订单号',
    });
    const csvUserImport = await fx.asUserAsync(() =>
      importCsv(fx.db, fx.projectId, userRuntime, {
        containerId: fx.tableId,
        text: '订单号,金额\nSKU-2,66',
        expectedRevision: readLayout(fx.db, fx.tableId).revision,
        key: 'csv-locked-k1',
        createColumns: [],
      })
    );
    expect(csvUserImport).toMatchObject({ ok: false, code: 'source_column_locked', committed: 0 });

    // 复制行跳过已锁定列。
    const duplicated = fx.asUser(() =>
      duplicateRow(userRuntime, { containerId: fx.tableId, rowId, expectedVersion: rowRev })
    );
    assert(duplicated.ok);
    const copiedRow = fx.records.read(duplicated.result.rowId);
    expect(copiedRow?.values[fx.fields.price.id]).toBeUndefined();
    expect(copiedRow?.values[fx.fields.code.id]).toBeUndefined();

    // 3) 普通 Agent CLI 直接写（write set / write add / write batch）同样受来源锁拦截。
    expect(
      await fx.cli(['write', 'set', fx.tableId, rowId, String(rowRev), '金额', '99'], {
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'source_column_locked' });
    expect(
      await fx.cli(['write', 'add', fx.tableId, '--file', fx.locator], {
        input: { 订单号: 'SKU-X', 金额: 10 },
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'source_column_locked' });

    // 4) CLI 不允许直接解锁，必须走界面用户动作。
    const layoutRev = readLayout(fx.db, fx.tableId).revision;
    expect(
      await fx.cli(
        [
          'structure',
          'column-ingest-lock',
          fx.tableId,
          fx.fields.price.id,
          String(layoutRev),
          'unlock',
        ],
        { expectedExitCode: 77 }
      )
    ).toMatchObject({ ok: false, code: 'user_interface_required' });

    // 列锁按来源共享，同一来源的另一份草稿不能借初始值切换生效中的锁。
    const saveSecondRule = (locked: boolean) =>
      fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
        input: {
          name: '价格更正',
          sourceId: 'src_price',
          mode: 'update_only',
          matchField: '订单号',
          writableFields: ['金额'],
          columnLocks: { 金额: locked },
        },
        expectedExitCode: 77,
      });
    expect(await saveSecondRule(false)).toMatchObject({ code: 'user_interface_required' });

    // 5) 正式 UI 用户动作解锁“金额”列后，用户和 Agent 均可修改“金额”，但“订单号”仍保持锁定。
    const uiUnlock = fx.asUser(() =>
      changeColumn(fx.db, fx.projectId, {
        kind: 'ingestLock',
        containerId: fx.tableId,
        columnId: fx.fields.price.id,
        expectedLayoutRevision: layoutRev,
        locked: false,
      })
    );
    expect(uiUnlock).toMatchObject({
      ok: true,
      result: { columnId: fx.fields.price.id, locked: false },
    });
    expect(
      userRuntime.layoutFor(fx.tableId).columns.find(c => c.columnId === fx.fields.price.id)
        ?.ingestSource
    ).toMatchObject({ sourceId: 'src_price', locked: false, active: false });

    expect(await saveSecondRule(true)).toMatchObject({ code: 'user_interface_required' });
    const unlockedUserWrite = await fx.asUserAsync(() =>
      userRuntime.source.writeCell({
        containerId: fx.tableId,
        rowId,
        columnId: fx.fields.price.id,
        expectedVersion: rowRev,
        value: 75,
      })
    );
    assert(unlockedUserWrite.ok);
    const revAfterUser = unlockedUserWrite.result.version;
    expect(
      await fx.cli(['write', 'set', fx.tableId, rowId, String(revAfterUser), '金额', '78'])
    ).toMatchObject({ committed: 1 });
    const revAfterAgent = fx.records.read(rowId)?.revision ?? revAfterUser;
    // “订单号”仍然锁定。
    expect(
      await fx.cli(
        ['write', 'set', fx.tableId, rowId, String(revAfterAgent), '订单号', '"SKU-NEW"'],
        {
          expectedExitCode: 1,
        }
      )
    ).toMatchObject({ ok: false, code: 'source_column_locked' });

    // 6) 按来源暂停（规则停用）：提交被拒，列锁定与来源不变。
    const paused = await fx.cli(['ingest', 'source-pause', fx.tableId, 'src_price']);
    expect(paused).toMatchObject({ sourceId: 'src_price', pausedRuleIds: [expect.any(String)] });
    expect(
      await fx.cli(
        [
          'ingest',
          'commit',
          fx.tableId,
          '价格同步',
          '--batch',
          'after-pause',
          '--file',
          fx.locator,
        ],
        { input: [{ 订单号: 'SKU-1', 金额: 80 }], expectedExitCode: 1 }
      )
    ).toMatchObject({ ok: false, code: 'rule_paused', committed: 0 });
    // 暂停后“订单号”仍然被锁。
    expect(
      await fx.asUserAsync(() =>
        userRuntime.source.writeCell({
          containerId: fx.tableId,
          rowId,
          columnId: fx.fields.code.id,
          expectedVersion: revAfterAgent,
          value: 'SKU-1-EDITED',
        })
      )
    ).toMatchObject({ ok: false, code: 'source_column_locked' });
    // 暂停期间其他来源仍不能抢占“订单号”。
    expect(
      await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
        input: {
          name: '新来源尝试',
          sourceId: 'src_other',
          mode: 'insert_only',
          writableFields: ['订单号'],
        },
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'column_source_conflict' });

    // 7) 按来源解绑会放开列锁，命令行不可代做。用户解绑后释放归属槽位、不可再启用或提交，历史回执仍可查询。
    expect(
      await fx.cli(['ingest', 'source-unbind', fx.tableId, 'src_price'], { expectedExitCode: 77 })
    ).toMatchObject({ ok: false, code: 'user_interface_required' });
    expect(
      await fx.cli(
        ['write', 'set', fx.tableId, rowId, String(revAfterAgent), '订单号', '"SKU-NEW"'],
        { expectedExitCode: 1 }
      )
    ).toMatchObject({ code: 'source_column_locked' });
    const unbound = fx.asUser(() =>
      unbindIngestSource(fx.db, fx.projectId, fx.tableId, 'src_price')
    );
    expect(unbound).toMatchObject({
      sourceId: 'src_price',
      releasedFieldIds: expect.arrayContaining([fx.fields.code.id, fx.fields.price.id]),
    });
    expect(
      await fx.cli(['ingest', 'rule-enable', fx.tableId, '价格同步'], { expectedExitCode: 1 })
    ).toMatchObject({ ok: false, code: 'rule_not_found' });
    expect(await fx.cli(['ingest', 'batch-get', fx.tableId, '价格同步', 'seed-1'])).toMatchObject({
      batchId: 'seed-1',
      provenance: { sourceId: 'src_price' },
    });
    // 解绑后新来源可以绑定“订单号”。
    expect(
      await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
        input: {
          name: '新来源接管',
          sourceId: 'src_other',
          mode: 'insert_only',
          writableFields: ['订单号'],
        },
      })
    ).toMatchObject({ sourceId: 'src_other', status: 'draft' });
    // 从未启用的来源没有锁，Agent 可以清理自己留下的草稿。
    expect(
      await fx.cli(['ingest', 'source-unbind', fx.tableId, 'src_other'])
    ).toMatchObject({ releasedFieldIds: [fx.fields.code.id] });
  });

  it('修改已启用的规则不能放开列锁，写入方式变化后须重新启用', async ({ onTestFinished }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);
    const base = {
      name: '价格同步',
      sourceId: 'src_price',
      mode: 'upsert',
      matchField: '订单号',
      writableFields: ['订单号', '金额', '备注'],
    };
    const save = (input: object, expectedExitCode = 0) =>
      fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], { input, expectedExitCode });
    const { ruleId } = z.object({ ruleId: z.string() }).parse(await save(base));
    const enable = () => fx.cli(['ingest', 'rule-enable', fx.tableId, ruleId]);
    const commit = (batch: string, expectedExitCode = 0) =>
      fx.cli(['ingest', 'commit', fx.tableId, ruleId, '--batch', batch, '--file', fx.locator], {
        input: [{ 订单号: 'SKU-1', 金额: 50 }],
        expectedExitCode,
      });
    const lockedLabels = async () =>
      z
        .object({ sourceLockedColumns: z.array(z.object({ label: z.string() })) })
        .parse(await fx.cli(['read', 'structure', fx.tableId]))
        .sourceLockedColumns.map(column => column.label);
    await enable();
    await commit('b-1');

    // 改名和重复保存不改变写入行为，自动录入照常运行。
    expect(await save({ ...base, ruleId, name: '价格更新' })).toMatchObject({ status: 'enabled' });

    // 移出一列等于放开它的锁。同来源的草稿还在用这一列时也一样，因为草稿不锁列。
    const withoutPrice = { ...base, ruleId, writableFields: ['订单号', '备注'] };
    expect(await save(withoutPrice, 77)).toMatchObject({
      code: 'user_interface_required',
      fieldId: fx.fields.price.id,
      message: expect.stringContaining('金额'),
    });
    await save({ ...base, name: '价格草稿', mode: 'update_only', writableFields: ['金额'] });
    expect(await save(withoutPrice, 77)).toMatchObject({ code: 'user_interface_required' });
    expect(await lockedLabels()).toEqual(['订单号', '金额', '备注']);
    await commit('b-2');

    // 换了写入方式就不再是用户确认过的规则：停止接收，列锁不放开。
    expect(await save({ ...base, ruleId, mode: 'update_only' })).toMatchObject({ status: 'paused' });
    expect(await commit('b-3', 1)).toMatchObject({ code: 'rule_paused' });
    expect(await lockedLabels()).toEqual(['订单号', '金额', '备注']);
    await enable();
    await commit('b-3');

    // 用户解锁后，这一列可以移出规则。
    fx.asUser(() =>
      changeColumn(fx.db, fx.projectId, {
        kind: 'ingestLock',
        containerId: fx.tableId,
        columnId: fx.fields.price.id,
        expectedLayoutRevision: readLayout(fx.db, fx.tableId).revision,
        locked: false,
      })
    );
    expect(await save(withoutPrice)).toMatchObject({ status: 'paused' });
    expect(await lockedLabels()).toEqual(['订单号', '备注']);
  });

  it('Agent 不能用改列结构或任务动作改写锁定列，不动已有值的设置照常可改', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture({ withTasks: true });
    onTestFinished(fx.close);
    const { status } = fx.fields;
    assert(status);
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '任务同步',
        sourceId: 'tracker',
        sourceLabel: '外部台账',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额', '任务状态'],
      },
    });
    const seeded = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await fx.cli(['write', 'add', fx.tableId, '--file', fx.locator], {
          input: { 订单号: 'T-1', 金额: 5, 任务状态: '待办' },
        })
      ).receipts[0];
    const claim = (key: string, expectedExitCode = 0) =>
      fx.cli(['task', 'claim', fx.tableId, seeded.id, String(fx.records.read(seeded.id)?.revision), key], {
        expectedExitCode,
      });
    // 启用前领取的任务，启用后也不能靠交付改写状态列。
    await claim('before');
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '任务同步']);
    const held = fx.records.read(seeded.id);
    assert(held);
    const locked = {
      ok: false,
      code: 'source_column_locked',
      message: expect.stringContaining('外部台账'),
    };
    expect(
      await fx.cli(['task', 'submit', fx.tableId, seeded.id, String(held.revision), 'done', '已完成'], {
        expectedExitCode: 1,
      })
    ).toMatchObject(locked);

    const revision = () => String(readLayout(fx.db, fx.tableId).revision);
    const structure = (argv: readonly string[], input?: unknown, expectedExitCode = 1) =>
      fx.cli(['structure', ...argv], { input, expectedExitCode });
    const price = fx.fields.price.id;
    expect(await structure(['column-delete', fx.tableId, price, revision()])).toMatchObject(locked);
    const preview = await fx.cli(['read', 'column-preview', fx.tableId, price, 'text']);
    expect(
      await structure(
        ['column-confirm', fx.tableId, price, revision(), 'text', '--file', fx.locator],
        preview
      )
    ).toMatchObject(locked);
    const options = status.options.map(({ id, name, category }) => ({ id, name, category }));
    const optionsCommand = () =>
      ['column-options', fx.tableId, status.id, revision(), '--file', fx.locator];
    expect(await structure(optionsCommand(), options.slice(0, 3))).toMatchObject(locked);
    expect(fx.records.read(seeded.id)).toEqual(held);

    await structure(optionsCommand(), [...options, { name: '已取消', category: 'canceled' }], 0);
    const renamed = z
      .object({ changeId: z.string() })
      .parse(await structure(['column-rename', fx.tableId, price, revision(), '含税金额'], undefined, 0));
    expect(
      await structure(['column-undo', fx.tableId, revision(), renamed.changeId])
    ).toMatchObject(locked);
  });

  it('状态由自动录入维护的任务不再列为可领取，并说明原因', async ({ onTestFinished }) => {
    const fx = await createIngestFixture({ withTasks: true });
    onTestFinished(fx.close);
    const { id, revision } = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await fx.cli(['write', 'add', fx.tableId, '--file', fx.locator], {
          input: { 订单号: 'T-1', 任务状态: '待办' },
        })
      ).receipts[0];
    expect(await fx.cli(['task', 'list', fx.tableId])).toMatchObject([{ rowId: id }]);
    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '任务同步',
        sourceId: 'tracker',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '任务状态'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '任务同步']);
    expect(await fx.cli(['task', 'list', fx.tableId])).toEqual([]);
    expect(await fx.cli(['task', 'next', fx.tableId])).toMatchObject({
      task: null,
      reason: expect.stringContaining('1 条因任务状态由自动录入维护而不可领取'),
      blocked: { source_column_locked: { count: 1 } },
    });
    expect(
      await fx.cli(['task', 'claim', fx.tableId, id, String(revision), 'k'], { expectedExitCode: 1 })
    ).toMatchObject({ code: 'source_column_locked' });
  });

  it('保留原列 agentEditable、验收与任务领取边界，不自动修改权限', async ({ onTestFinished }) => {
    const fx = await createIngestFixture({ withTasks: true });
    onTestFinished(fx.close);
    assert(fx.fields.status && fx.fields.acceptance);

    // 验收列不可设为自动录入可写列。
    expect(
      await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
        input: {
          name: '非法写验收',
          sourceId: 'src_task',
          mode: 'upsert',
          matchField: '订单号',
          writableFields: ['订单号', '验收'],
        },
        expectedExitCode: 1,
      })
    ).toMatchObject({ ok: false, code: 'agent_edit_disabled' });

    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '任务同步',
        sourceId: 'src_task',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额', '备注', '任务状态'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '任务同步']);

    // 先写入一条待办任务。
    const first = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await fx.cli(
          ['ingest', 'commit', fx.tableId, '任务同步', '--batch', 't-1', '--file', fx.locator],
          { input: [{ 订单号: 'TASK-1', 金额: 100, 备注: '初始', 任务状态: '待办' }] }
        )
      );

    // 用户关闭“备注”的 Agent 编辑权限。
    const rev = readLayout(fx.db, fx.tableId).revision;
    const deny = fx.asUser(() =>
      changeColumn(fx.db, fx.projectId, {
        kind: 'agentAccess',
        containerId: fx.tableId,
        columnId: fx.fields.note.id,
        expectedLayoutRevision: rev,
        agentEditable: false,
      })
    );
    expect(deny).toMatchObject({ ok: true });

    // 自动录入尝试写“备注”时被 agent_edit_disabled 拦截，且不会自动恢复权限。
    const deniedPreview = await fx.cli(
      ['ingest', 'preview', fx.tableId, '任务同步', '--file', fx.locator],
      { input: [{ 订单号: 'TASK-1', 备注: '覆盖尝试' }] }
    );
    expect(deniedPreview).toMatchObject({
      canCommit: false,
      issues: [expect.objectContaining({ code: 'agent_edit_disabled', column: '备注' })],
    });
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '任务同步', '--batch', 't-deny', '--file', fx.locator],
        { input: [{ 订单号: 'TASK-1', 备注: '覆盖尝试' }], expectedExitCode: 1 }
      )
    ).toMatchObject({ ok: false, code: 'agent_edit_disabled', fieldId: fx.fields.note.id });
    expect(
      readLayout(fx.db, fx.tableId).columns.find(c => c.columnId === fx.fields.note.id)
        ?.agentEditable
    ).toBe(false);

    // 省略“备注”只更新“金额”时仍可提交。
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '任务同步', '--batch', 't-ok-omit', '--file', fx.locator],
        { input: [{ 订单号: 'TASK-1', 金额: 200 }] }
      )
    ).toMatchObject({ committed: 1, updatedCount: 1, changedCount: 1 });

    // 有验收列的任务表：自动录入写“已完成”仍返回 approval_required。
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '任务同步', '--batch', 't-done', '--file', fx.locator],
        { input: [{ 订单号: 'TASK-1', 任务状态: '已完成' }], expectedExitCode: 1 }
      )
    ).toMatchObject({ ok: false, code: 'approval_required' });

    // 其他对话领取后，自动录入修改任务状态返回 already_claimed。
    const currentRow = fx.records.read(first.receipts[0].id);
    assert(currentRow);
    fx.setCaller({ kind: 'run', conversationId: 'conv_claimer', agentId: 'worker', runId: 'r_c' });
    const claimed = fx.records.write({
      kind: 'claim',
      id: currentRow.id,
      expectedRevision: currentRow.revision,
    });
    assert(claimed.kind === 'written');
    expect(
      await fx.cli(
        ['ingest', 'commit', fx.tableId, '任务同步', '--batch', 't-claimed', '--file', fx.locator],
        {
          input: [{ 订单号: 'TASK-1', 任务状态: '待审核' }],
          conversationId: 'conv_sync',
          expectedExitCode: 1,
        }
      )
    ).toMatchObject({ ok: false, code: 'already_claimed' });
  });

  it('列重命名后规则继续按稳定字段 ID 生效，预览、提交与锁定提示均反映新列名', async ({
    onTestFinished,
  }) => {
    const fx = await createIngestFixture();
    onTestFinished(fx.close);

    await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
      input: {
        name: '稳定字段同步',
        sourceId: 'src_rename',
        mode: 'upsert',
        matchField: '订单号',
        writableFields: ['订单号', '金额'],
      },
    });
    await fx.cli(['ingest', 'rule-enable', fx.tableId, '稳定字段同步']);

    const first = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await fx.cli(
          ['ingest', 'commit', fx.tableId, '稳定字段同步', '--batch', 'r-1', '--file', fx.locator],
          { input: [{ 订单号: 'REN-1', 金额: 40 }] }
        )
      );

    // 重命名两列：订单号 -> 单据编号，金额 -> 含税金额。
    const rev1 = readLayout(fx.db, fx.tableId).revision;
    const rename1 = fx.asUser(() =>
      changeColumn(fx.db, fx.projectId, {
        kind: 'rename',
        containerId: fx.tableId,
        columnId: fx.fields.code.id,
        expectedLayoutRevision: rev1,
        name: '单据编号',
      })
    );
    assert(rename1.ok);
    const rename2 = fx.asUser(() =>
      changeColumn(fx.db, fx.projectId, {
        kind: 'rename',
        containerId: fx.tableId,
        columnId: fx.fields.price.id,
        expectedLayoutRevision: rename1.result.revision,
        name: '含税金额',
      })
    );
    assert(rename2.ok);

    // 规则列表保持原稳定字段 ID，但展示新列名。
    const listed = await fx.cli(['ingest', 'rule-list', fx.tableId]);
    expect(listed).toMatchObject({
      rules: [
        {
          matchFieldId: fx.fields.code.id,
          matchFieldLabel: '单据编号',
          columns: [
            { fieldId: fx.fields.code.id, label: '单据编号', lockActive: true },
            { fieldId: fx.fields.price.id, label: '含税金额', lockActive: true },
          ],
        },
      ],
    });

    // 使用新列名或稳定字段 ID 均可正常更新同一行。
    const byNewName = await fx.cli(
      ['ingest', 'commit', fx.tableId, '稳定字段同步', '--batch', 'r-2', '--file', fx.locator],
      { input: [{ 单据编号: 'REN-1', 含税金额: 55 }] }
    );
    expect(byNewName).toMatchObject({ committed: 1, updatedCount: 1, changedCount: 1 });
    expect(fx.records.read(first.receipts[0].id)?.values[fx.fields.price.id]).toBe(55);

    const byFieldId = await fx.cli(
      ['ingest', 'commit', fx.tableId, '稳定字段同步', '--batch', 'r-3', '--file', fx.locator],
      {
        input: [
          {
            [fx.fields.code.id]: 'REN-1',
            [fx.fields.price.id]: 65,
          },
        ],
      }
    );
    expect(byFieldId).toMatchObject({ committed: 1, updatedCount: 1, changedCount: 1 });
    expect(fx.records.read(first.receipts[0].id)?.values[fx.fields.price.id]).toBe(65);

    // 直接写入锁定列时的错误提示显示最新列名“含税金额”。
    const latestRev = fx.records.read(first.receipts[0].id)?.revision ?? 0;
    const lockedWrite = await fx.asUserAsync(() =>
      fx.rowsFor(fx.db, fx.projectId, true).source.writeCell({
        containerId: fx.tableId,
        rowId: first.receipts[0].id,
        columnId: fx.fields.price.id,
        expectedVersion: latestRev,
        value: 999,
      })
    );
    expect(lockedWrite).toMatchObject({
      ok: false,
      code: 'source_column_locked',
      message: expect.stringContaining('含税金额'),
    });
    expect(lockedWrite.ok ? '' : lockedWrite.message).not.toContain('列「金额」');
  });
});
