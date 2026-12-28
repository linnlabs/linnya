import { expect, it, vi } from 'vitest';
import type { InboxAutomationRequest, InboxRule, InboxRuleSpec } from '@app/schemas/inbox';
import { createDataEntryReceiver } from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { createScheduledDeliveryRecorder } from 'src/app-hosts/linnya/adapters/persistence/scheduled-tasks/recordScheduledDelivery';
import { createSqliteInbox } from 'src/app-hosts/linnya/adapters/persistence/inbox/sqliteInbox';
import { createSqliteRegistrations } from 'src/app-hosts/linnya/adapters/persistence/inbox-automation/sqliteRegistrations';
import { createInboxRegistration } from 'src/app-hosts/linnya/application/inbox-automation';
import { createProjectInbox } from 'src/app-hosts/linnya/application/inbox';
import { attachProjectCli } from './fixtures/baseCli';
import { taskTable } from './fixtures/baseTaskTable';

async function setup() {
  const p = await attachProjectCli(await taskTable());
  const { table, command, db, locator, projectId: project_id } = p;
  const rule = '登记来件';
  await command(['ingest', 'rule-save', table, '--file', locator], {
    name: rule, sourceId: 'mail', mode: 'upsert', matchField: '提纲', writableFields: ['提纲', '交期'],
  });
  await command(['ingest', 'rule-enable', table, rule]);
  const cli = p.plugin.pluginCli;
  if (!cli) throw new Error('缺少表格命令');
  const errors = vi.fn();
  const submit = vi.fn(createDataEntryReceiver({
    resolveCli: id => id === 'base' ? { pluginId: id, cli } : undefined, internalDataContext: p.context,
  }, createScheduledDeliveryRecorder(db, vi.fn()), errors));
  const originals = createSqliteInbox(db);
  const connect = () => {
    const registration = createInboxRegistration(createSqliteRegistrations(db), originals, vi.fn(), errors);
    registration.start(submit);
    return registration;
  };
  let runtime = connect();
  const message = { source: 'mail', account: 'office', external_id: 'one', title: '样本', summary: '2027-01-04' };
  const spec: InboxRuleSpec = {
    name: '样品交期', source: message.source, account: message.account, plugin_id: 'base', target_id: table, rule_id: rule,
    mappings: [{ from: 'title', to: '提纲' }, { from: 'summary', to: '交期' }],
  };
  function receive(...entries: unknown[]) {
    return createProjectInbox(originals, vi.fn(), runtime).receive(project_id, { entries });
  }
  function request(input: InboxAutomationRequest) { return runtime.request(input); }
  function list(item_id?: string) {
    const result = request({ action: 'list', project_id, item_id });
    if (result.kind !== 'list') throw new Error('登记列表不可用');
    return result.jobs;
  }
  const sample = receive(message).results[0];
  if (sample.status !== 'created') throw new Error('收件失败');
  const item_id = sample.id;
  function propose() {
    const draft = request({ action: 'propose', project_id, spec });
    if (draft.kind !== 'rule') throw new Error('未生成草稿');
    return draft.rule;
  }
  const ref = ({ id: subscription_id, version }: InboxRule) => ({ project_id, subscription_id, version });
  function preview(draft: InboxRule) {
    const sampleRef = { ...ref(draft), item_id };
    const result = request({ action: 'preview', ...sampleRef });
    if (result.kind !== 'preview' || !result.binding) throw new Error(JSON.stringify(result));
    return { ...sampleRef, binding: result.binding };
  }
  const draft = propose();
  const grant = preview(draft);
  const enabled = request({ action: 'enable', ...grant });
  if (enabled.kind !== 'rule') throw new Error('启用失败');
  return { receive, request, list, project_id, db, submit, errors, ref, enabled: enabled.rule, preview, propose,
    grant, sample, next: { ...message, title: '送样', external_id: 'two' },
    restart() { runtime.stop(); runtime = connect(); },
    close() { runtime.stop(); p.close(); } };
}

it('授权只管新来件，登记失败整批回滚，暂停后恢复原工作，跨项目和过期版本无权操作', async ({ onTestFinished }) => {
  const f = await setup();
  onTestFinished(f.close);
  const { request, next, receive, list, db } = f;
  expect(list()).toEqual([]);
  expect(f.enabled.destination).toMatchObject({ rule: '登记来件' });
  expect(request({ action: 'enable', ...f.grant })).toMatchObject({ code: 'conflict' });
  expect(request({ action: 'enable', ...f.preview(f.propose()) })).toMatchObject({ code: 'duplicate' });
  expect(request({ action: 'list', project_id: 'other' })).toMatchObject({ code: 'project_unavailable' });
  db.exec("CREATE TRIGGER unavailable BEFORE INSERT ON inbox_registrations BEGIN SELECT RAISE(ABORT,'storage offline'); END");
  expect(() => receive({ ...next, account: 'other' }, next)).toThrow('storage offline');
  db.exec('DROP TRIGGER unavailable');
  expect(receive({ ...next, account: 'other' }, next, next, { ...next, external_id: 'out', direction: 'outgoing' })
    .results.map(value => value.status)).toEqual(['created', 'created', 'duplicate', 'created']);
  expect(list()).toHaveLength(1);
  const paused = request({ action: 'pause', ...f.ref(f.enabled) });
  if (paused.kind !== 'rule') throw new Error('暂停失败');
  expect(request({ action: 'enable', ...f.preview(f.propose()) })).toMatchObject({ code: 'duplicate' });
  receive({ ...next, external_id: 'while-paused' });
  f.restart();
  await new Promise(resolve => setImmediate(resolve));
  expect(list().map(work => work.state)).toEqual(['queued']);
  expect(request({ action: 'enable', ...f.preview(paused.rule) })).toMatchObject({ kind: 'rule' });
  await vi.waitFor(() => expect(list()[0].state).toBe('committed'));
  expect(list()).toHaveLength(1);
  expect(list(f.sample.id)).toEqual([]);
  expect(list(list()[0].item_id)[0].result).toMatchObject({ createdCount: 1, status: 'committed' });
  expect(f.errors).not.toHaveBeenCalled();
});

it('目标已提交而宿主记回执失败，重新装配只查同批次，不再写入', async ({ onTestFinished }) => {
  const f = await setup();
  onTestFinished(f.close);
  f.db.exec(`CREATE TRIGGER lose_receipt BEFORE UPDATE ON inbox_registrations
    WHEN NEW.state='committed' BEGIN SELECT RAISE(ABORT,'receipt lost'); END`);
  f.receive(f.next);
  await vi.waitFor(() => expect(f.errors).toHaveBeenCalledOnce());
  const work = f.list()[0];
  expect(work.state).toBe('running');
  // 同一故障在恢复时还存在，启动和其他项目查询不受它影响。
  f.restart();
  expect(f.errors).toHaveBeenCalledTimes(2);
  expect(f.list()[0].state).toBe('running');
  f.db.exec('DROP TRIGGER lose_receipt');
  f.submit.mockClear();
  f.restart();
  expect(f.list()[0]).toMatchObject({ id: work.id, state: 'committed', result: { replayed: true } });
  f.receive(f.next);
  f.restart();
  expect(f.submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ action: 'receipt', batchId: work.id }), expect.anything());
});

it('回执缺失时仅核对，人工结论与插件确认分开，不能越权重发', async ({ onTestFinished }) => {
  const f = await setup();
  onTestFinished(f.close);
  f.receive(f.next);
  const work = createSqliteRegistrations(f.db).claim();
  if (!work) throw new Error('未领取工作');
  f.restart();
  const job = { project_id: f.project_id, work_id: work.id, attempt: work.attempt };
  expect(f.request({ action: 'check', ...job })).toMatchObject({ job: { state: 'uncertain' } });
  expect(f.request({ action: 'retry', ...job })).toMatchObject({ code: 'retry_unavailable' });
  expect(f.request({ action: 'verify', ...job })).toMatchObject({ job: { state: 'verified', result: { status: 'unconfirmed' } } });
  expect(f.request({ action: 'dismiss', ...job })).toMatchObject({ code: 'conflict' });
  expect(f.submit.mock.calls.some(([input]) => (input instanceof Object && 'action' in input && input.action === 'commit'))).toBe(false);
});

it('明确拒绝的工作可由用户按原批次重试，重复点击不新建工作，移除只取消排队', async ({ onTestFinished }) => {
  const f = await setup();
  onTestFinished(f.close);
  f.submit.mockReturnValueOnce({ status: 'rejected', code: 'receiver_unavailable', message: '插件已停用' });
  f.receive(f.next);
  await vi.waitFor(() => expect(f.list()[0].state).toBe('rejected'));
  const first = f.list()[0];
  const retry = { action: 'retry', project_id: f.project_id, work_id: first.id, attempt: first.attempt } as const;
  expect(f.request(retry)).toMatchObject({ job: { state: 'queued' } });
  expect(f.request(retry)).toMatchObject({ code: 'retry_unavailable' });
  await vi.waitFor(() => expect(f.list()[0]).toMatchObject({ id: first.id, state: 'committed', attempt: 2 }));
  f.receive({ ...f.next, external_id: 'later' });
  f.request({ action: 'remove', ...f.ref(f.enabled) });
  f.restart();
  expect(f.list().map(job => job.state)).toEqual(['cancelled', 'committed']);
});
