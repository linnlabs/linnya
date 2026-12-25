import { expect, it, vi } from 'vitest';
import { createDataEntryReceiver, startPluginCliShellBridgeRuntime } from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { createScheduledDeliveryRecorder } from 'src/app-hosts/linnya/adapters/persistence/scheduled-tasks/recordScheduledDelivery';
import { z } from 'zod';
import { attachProjectCli } from './fixtures/baseCli';
import { taskTable } from './fixtures/baseTaskTable';

it('录入的实际值、来源及回执同事务提交，已接收批次重放不覆盖后续修改', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { command, table, records, roles, locator } = p;
  const rule = '交期同步';
  await command(['ingest', 'rule-save', table, '--file', locator], {
    name: rule,
    sourceId: 'orders',
    sourceLabel: '订单目录',
    mode: 'upsert',
    matchField: '提纲',
    writableFields: ['提纲', '交期'],
  });
  const payload = [{ 提纲: '秋季方案', 交期: '2027-01-10' }];
  const submit = (batch: string, data: typeof payload, exit = 0) =>
    command(['ingest', 'commit', table, rule, '--batch', batch, '--file', locator], data, exit);
  expect(
    await command(['ingest', 'preview', table, rule, '--file', locator], payload)
  ).toMatchObject({
    createdCount: 1,
    canCommit: false,
  });
  await command(['ingest', 'rule-enable', table, rule]);
  // 在真实记录写完、回执尚未落盘处制造故障，随后同号重发必须仍是新增。
  p.db.exec(
    "CREATE TRIGGER reject_ingest BEFORE INSERT ON base_ingest_batches BEGIN SELECT RAISE(ABORT,'receipt unavailable'); END"
  );
  expect(await submit('first', payload, 1)).toMatchObject({
    message: expect.stringContaining('receipt unavailable'),
  });
  p.db.exec('DROP TRIGGER reject_ingest');
  const first = await submit('first', payload);
  expect(first).toMatchObject({ createdCount: 1, replayed: false });
  const { id } = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) }).parse(first)
    .receipts[0];
  const source = records.readCellSource(id, roles.due);
  expect(source).toMatchObject({
    kind: 'automation',
    sourceId: 'orders',
    sourceLabel: '订单目录',
    batchId: 'first',
    writtenAt: expect.any(Number),
  });
  const revision = records.read(id)?.revision;
  expect(await submit('second', payload)).toMatchObject({ changedCount: 0, unchangedCount: 1 });
  expect(records.readCellSource(id, roles.due)).toEqual(source);
  expect(records.read(id)?.revision).toBe(revision);
  const correction = [{ 提纲: '秋季方案', 交期: '2027-01-12' }];
  expect(await submit('correction', correction)).toMatchObject({ changedCount: 1 });
  await command(['ingest', 'source-pause', table, 'orders']);
  expect(await submit('first', payload)).toMatchObject({ replayed: true });
  expect(await submit('third', payload, 1)).toMatchObject({ code: 'rule_paused' });
  expect(records.read(id)?.values[roles.due]).toBe('2027-01-12');
  expect(records.readCellSource(id, roles.due)).toMatchObject({
    kind: 'automation',
    batchId: 'correction',
  });
  expect(records.readCellSource(id, roles.instructions)).toMatchObject({
    kind: 'automation',
    batchId: 'first',
  });
});

it('无会话进程、外部调用和会话内命令共享正式回执及自动化身份', async ({ onTestFinished }) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, command, locator, projectId, records, roles } = p;
  const rule = '日程更新';
  const { ruleId } = z.object({ ruleId: z.string() }).parse(await command(
    ['ingest', 'rule-save', table, '--file', locator],
    { name: rule, sourceId: 'orders', mode: 'upsert', matchField: '提纲', writableFields: ['提纲', '交期'] },
  ));
  const cli = p.plugin.pluginCli;
  if (!cli) throw new Error('未注册表格命令');
  const dependencies = {
    resolveCli: (id: string) => id === 'base' ? { pluginId: id, cli } : undefined,
    internalDataContext: p.context,
  };
  const report = vi.fn();
  const submit = createDataEntryReceiver(dependencies, createScheduledDeliveryRecorder(p.db, vi.fn()), report);
  const bridge = await startPluginCliShellBridgeRuntime({
    ...dependencies, diagnostics: { recordUnexpectedFailure: report },
  });
  onTestFinished(() => bridge.closeAndWait());
  const scope = { projectId, signal: new AbortController().signal };
  const scheduled = { taskId: 'daily', runId: 'invocation' };
  const connection = bridge.openDataEntry(body => submit(body, { ...scope, scheduled }));
  const request = async (body: unknown) => {
    const res = await fetch(connection.environment.LINNYA_DATA_ENTRY_URL, {
      method: 'POST', headers: { authorization: 'Bearer ' + connection.environment.LINNYA_DATA_ENTRY_TOKEN },
      body: JSON.stringify(body),
    });
    return res.json();
  };
  const target = { pluginId: 'base', targetId: table, ruleId, batchId: 'snapshot-1' };
  const rows = [{ 提纲: '包装', 交期: '2027-01-07' }];
  const commit = { ...target, rows, action: 'commit' };
  const query = { ...target, action: 'receipt' };
  expect(await request(query)).toEqual({ status: 'unconfirmed' });
  // 草稿也要能看出数据本身能不能用，不能只说规则尚未启用。
  const preview = (data: object[]) => request({ ...commit, action: 'preview', rows: data });
  expect(await preview(rows)).toMatchObject({
    status: 'preview', canCommit: false, issuesTotal: 0, message: expect.stringContaining('草稿'),
  });
  expect(await preview([...rows, { 提纲: '出货', 交期: '下周' }, { 提纲: '封箱', 交期: 7 }])).toMatchObject({
    status: 'preview', canCommit: false, issuesTotal: 2, message: '第 2 项：「交期」需要YYYY-MM-DD 日历日。',
  });
  expect(await request(commit)).toMatchObject({ status: 'rejected' });
  await command(['ingest', 'rule-enable', table, ruleId]);
  expect(await request({ ...commit, rows: [{ '': '缺少列名' }] })).toMatchObject({
    status: 'rejected', code: 'invalid_request',
  });
  expect(submit(commit, { ...scope, projectId: 'other' })).toMatchObject({ code: 'table_unavailable' });
  expect(await request({ ...commit, rows: [...rows, { 提纲: '出货', 未授权: 3 }] })).toMatchObject({ status: 'rejected' });
  expect(await request(query)).toEqual({ status: 'unconfirmed' });
  expect(await request(commit)).toMatchObject({ status: 'committed', createdCount: 1, replayed: false });
  connection.close();
  const receipt = await command(['ingest', 'batch-get', table, ruleId, target.batchId]);
  expect(receipt).toMatchObject({ provenance: { callerKind: 'automation', scheduled, conversationId: null } });
  const { id } = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) }).parse(receipt).receipts[0];
  expect(records.readHistory(id, { limit: 10 }).entries[0].actor.kind).toBe('automation');
  expect(records.readCellSource(id, roles.due)).toMatchObject({ kind: 'automation', batchId: target.batchId, ruleId });
  expect(submit(query, scope)).toMatchObject({ status: 'committed', createdCount: 1 });
  // 在首次自动写入后加系统列，回填和后续更新必须保留同一种执行身份。
  const { columnId } = z.object({ columnId: z.string() }).parse(await command(
    ['structure', 'column-add', table, String(p.layout().revision), '--file', locator],
    { name: '修改人', type: 'modified_by' },
  ));
  const readEditor = async () => {
    const row = await command(['read', 'row', table, id]);
    expect(row).toMatchObject({
      cells: { [columnId]: { kind: 'actor', actor: { kind: 'automation' } } },
      presentation: { [columnId]: { text: '自动化' } },
    });
  };
  await readEditor();
  const correction = [{ 提纲: '包装', 交期: '2027-01-09' }];
  expect(submit({ ...commit, rows: correction }, scope)).toMatchObject({ code: 'idempotency_conflict' });
  expect(submit({ ...commit, rows: correction, batchId: 'snapshot-2' }, scope)).toMatchObject({ status: 'committed', changedCount: 1 });
  await readEditor();
  expect(submit(commit, scope)).toMatchObject({ replayed: true });
  expect(records.readCellSource(id, roles.due)).toMatchObject({ batchId: 'snapshot-2' });
  expect(records.readHistory(id, { limit: 10 }).entries).toHaveLength(2);
  expect(report).not.toHaveBeenCalled();
});
