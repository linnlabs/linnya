import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkbenchBatchPendingSchema, WorkbenchBatchResultSchema } from '@app/schemas/workbench-batch';
import { WorkbenchHandledPageSchema } from '@app/schemas/workbench';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { createProjectLifecycle } from 'src/domains/projects';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { createConversationActivityPorts } from '../../../adapters/persistence/run-registry';
import { createWorkbenchPorts } from '../../../adapters/workbench';
import { createDecisionFixture } from '../../conversation-decisions/__tests__/decisionFixture';
import { createCoreCli } from '../../core-cli';
import { createLinnyaCommandRuntime } from '../../linnya-command';
import { invokePluginCliContribution } from '../../plugin-cli-shell-bridge';
import { createWorkbenchBatches } from '..';
import { startWorkbenchHttp } from './workbenchHttp';

async function setup() {
  const fixture = await createDecisionFixture();
  const app = fixture.open();
  const { db, decisions } = app;
  const changed = vi.fn();
  const notify = vi.fn(async () => undefined);
  const activity = createConversationActivityPorts(db, { readControlPending: () => [] });
  const ports = { ...createWorkbenchPorts(db, {
    activity, decisions, delegations: app.delegationReader, listSchedules: () => [],
    respond: async () => { throw new Error('不应代答'); }, readMessageTail: async () => { throw new Error('没有提问'); },
    reportFailure: vi.fn(),
  }), workItems: () => [] };
  const batches = createWorkbenchBatches({ ports, decisions, onChanged: changed, notify });
  const http = await startWorkbenchHttp(ports, batches);
  const createFor = (environment: 'terminal' | 'agent_shell') => createCoreCli(db, 30000, app.fileReader, createVisionForegroundMask(), activity, { environment, readBatches: () => batches });
  const dependencies = { coreCli: createFor('agent_shell'), internalDataContext: {}, resolveCli: () => undefined, createInvocationId: () => 'needs',
    readConversationProjectId: async (id: string) => (await app.eventStore.getConversationMetadata(id))?.project_id };
  await app.startRun('current', 'root');
  const otherProject = createProjectLifecycle(db).create({ name: '另一个项目' });
  await app.startRun('elsewhere', 'other', 'default', otherProject);
  const cli = (args: string[], signal = new AbortController().signal, level: 'standard' | 'read_only' = 'standard', agentRunId = 'root') => invokePluginCliContribution({
    target: { kind: 'core' }, argv: ['needs', ...args], dependencies,
    scope: { conversationId: 'current', agentRunId, conversationRoot: fixture.root, invocationIdPrefix: 'test',
      permission: { internalDataAccess: 'allowed', effectiveLevel: level }, permissionSubject: 'shell',
      hostInference: { status: 'unavailable', reason: 'test' }, signals: [signal] },
  });
  const external = createLinnyaCommandRuntime({ dependencies: { ...dependencies, coreCli: createFor('terminal') }, conversationAdmission: app.workDirectoryAdmission,
    readExternalSender: () => null, diagnostics: { recordUnexpectedFailure: vi.fn() } });
  async function card(title: string, options: { other?: boolean; noRecommendation?: boolean; file?: boolean } = {}) {
    const result = await app.cli(options.other ? 'elsewhere' : 'current', options.other ? 'other' : 'root', [
      'create', '--title', title, '--body', options.file ? '[图表](chart.html)' : '调整图表，核对可读性', '--option', 'a=直接标注', '--option', 'b=加图例',
      ...(options.noRecommendation ? [] : ['--recommend', 'a']),
    ]);
    const id = /dec_[0-9a-f]+/u.exec(result.stdout)?.[0];
    if (!id) throw new Error(result.stderr);
    return id;
  }
  async function pending() {
    await vi.waitFor(() => expect(batches.pending()).not.toBeNull());
    const response = await http.request('/batch');
    const { batch } = WorkbenchBatchPendingSchema.parse(await response.json());
    if (!batch) throw new Error('清单没有出现');
    return batch;
  }
  const reply = (id: string, item_ids: string[] | null) => http.request(`/batch/${id}/reply`, 'POST', { item_ids });
  return { app, fixture, changed, notify, cli, card, pending, reply, http, external,
    async close() { http.close(); app.close(); await fixture.cleanup(); } };
}

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => { t = await setup(); });
afterEach(async () => t.close());

it('从本项目清单答复。材料在确认期间改变时不执行，其他卡照常，去掉的和不在清单的都不答', async () => {
  await t.app.writeFile('current', 'chart.html', '第一版');
  const changed = await t.card('图表预览', { file: true });
  const chosen = await t.card('指定图例', { noRecommendation: true });
  const omitted = await t.card('临时去掉');
  const except = await t.card('排除');
  const skipped = await t.card('单独决定', { noRecommendation: true });
  const result = t.cli(['confirm', '--choose', `${chosen}=b`, '--except', except]);
  const batch = await t.pending();
  expect(batch.items.map(item => item.id)).toEqual(expect.arrayContaining([changed, chosen, omitted]));
  expect(batch.items).toHaveLength(3);
  expect(batch.skipped).toMatchObject([{ id: skipped, reason: 'no_recommendation' }]);
  expect(t.notify).toHaveBeenCalledTimes(1);
  expect((await t.reply(batch.id, [chosen, except])).status).toBe(400);
  expect((await t.reply(batch.id, [skipped])).status).toBe(400);
  expect(t.app.deliveries.list()).toEqual([]);
  await t.app.writeFile('current', 'chart.html', '第二版');
  const response = await t.reply(batch.id, [changed, chosen, chosen]);
  expect(WorkbenchBatchResultSchema.parse(await response.json()).results).toEqual(expect.arrayContaining([
    { id: changed, outcome: 'changed' }, { id: chosen, outcome: 'done' },
  ]));
  expect((await result).exitCode).toBe(0);
  expect((await t.app.decisions.readCard(chosen))?.answer).toMatchObject({ option_id: 'b', answered_by: 'user' });
  expect(t.app.deliveries.list()).toHaveLength(1);
  expect((await t.reply(batch.id, [chosen])).status).toBe(409);
  expect(await (await t.http.request('/batch')).json()).toEqual({ batch: null });
  expect(t.changed).toHaveBeenCalledTimes(3);
});

it('跨项目时终端只能拿到其他项目的件数，不能指定或排除其他项目的编号', async () => {
  const local = await t.card('当前的图表');
  const other = await t.card('保密的图表', { other: true });
  const list = await t.cli(['list'], undefined, 'read_only');
  expect(list.stdout).toContain(local);
  expect(list.stdout).not.toContain(other);
  for (const args of [['--except', other], ['--choose', `${other}=b`], ['--choose', `${local}=bad`]]) {
    expect((await t.cli(['confirm', '--all-projects', ...args])).exitCode).toBe(1);
  }
  const result = t.cli(['confirm', '--all-projects']);
  const batch = await t.pending();
  expect(batch.items.map(item => item.title)).toContain('保密的图表');
  await t.reply(batch.id, [local, other]);
  const output = await result;
  expect(output.stdout).toContain(local);
  for (const secret of [other, '保密的图表', '另一个项目']) expect(output.stdout + output.stderr).not.toContain(secret);
  expect((await t.app.decisions.readCard(other))?.answer?.answered_by).toBe('user');
});

it('同一时刻只等一份确认。取消或请求方中止后不得补交答复', async () => {
  const id = await t.card('不执行');
  const cancelled = t.cli(['confirm']);
  const first = await t.pending();
  expect((await t.cli(['confirm'])).exitCode).toBe(1);
  expect(await (await t.reply(first.id, null)).json()).toEqual({ results: [] });
  expect((await cancelled).exitCode).toBe(0);
  const controller = new AbortController();
  const stopped = t.cli(['confirm'], controller.signal);
  const second = await t.pending();
  controller.abort();
  await expect(stopped).rejects.toMatchObject({ code: 'cancelled' });
  expect(await (await t.reply(second.id, [id])).json()).toEqual({ code: 'workbench.batch_closed' });
  expect(t.app.deliveries.list()).toEqual([]);
});

it('没有可处理项、只读或被派出的对话都不弹清单，已处理列表可显示无选项的答复', async () => {
  await t.app.writeFile('current', 'chart.html', '初版');
  const id = await t.card('先看图表', { file: true });
  await t.app.writeFile('current', 'chart.html', '新版');
  expect((await t.cli(['confirm'])).exitCode).toBe(0);
  const none = await t.card('都不合适');
  await t.app.decisions.answerAsUser(none, { option_id: null, note: '重画', materials_revision: null });
  const handled = WorkbenchHandledPageSchema.parse(await (await t.http.request('/handled')).json());
  expect(handled.items).toMatchObject([{ id: none, option_label: null, note: '重画' }]);
  await t.card('有推荐');
  await expect(t.cli(['confirm'], undefined, 'read_only')).rejects.toMatchObject({ code: 'permission_denied' });
  t.fixture.delegate('elsewhere', 'current', '委派');
  expect((await t.cli(['confirm'])).exitCode).toBe(1);
  expect(t.notify).not.toHaveBeenCalled();
  expect((await t.app.decisions.readCard(id))?.status).toBe('open');
});

it('同步子运行和在前台运行的定时任务都不能借用对话身份发起确认', async () => {
  const id = await t.card('等待本人决定');
  t.app.db.exec(`INSERT INTO runs(id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts)
    VALUES ('child', 'current', 'agent', 'running', 'root', 'subagent_general', 42)`);
  expect((await t.cli(['confirm'], undefined, 'standard', 'child')).exitCode).toBe(77);
  // 定时执行也走 foreground，必须根据接纳时冻结的来源区分。
  t.app.db.prepare(`UPDATE agent_run_descriptors SET descriptor_json = json_set(descriptor_json, '$.options.scheduled_run', json(?))
    WHERE run_id = 'root'`).run(JSON.stringify({ task_id: 'task', task_run_id: 'planned', planned_at: 1 }));
  expect((await t.cli(['confirm'])).exitCode).toBe(77);
  expect(t.notify).not.toHaveBeenCalled();
  expect((await t.app.decisions.readCard(id))?.status).toBe('open');
});

it('外部 linnya_command 无需借用 Agent 根身份，核对同一对话材料不阻塞，确认前不写入', async () => {
  await t.app.writeFile('current', 'chart.html', '初版');
  const id = await t.card('图表', { file: true });
  const result = t.external.invoke({ conversationId: 'current', agentRunId: 'cli', toolCallId: 'call', inputFiles: [], argv: ['needs', 'confirm'],
    permission: createCommandRunPermissionSnapshot({ rootAgentRunId: CommandAgentRunIdSchema.parse('cli'), capturedAtMs: 1,
      settings: { schema_version: 1, kind: 'command_permission_settings', revision: 1, permission_level: 'standard',
        internal_data_access: 'allowed', external_command_approval: 'user_only', gui_control: 'denied', local_ipc_control: 'denied',
        process_lifecycle: 'terminate_with_run' } }),
  });
  const batch = await t.pending();
  expect(batch.requester).toEqual({ kind: 'external', name: null });
  expect(t.app.deliveries.list()).toHaveLength(0);
  await t.reply(batch.id, [id]);
  expect(await result).toMatchObject({ exitCode: 0 });
});

it('等待时主控恢复可用，重新归主控的卡不再按旧清单答复', async () => {
  await t.app.startRun('worker', 'worker-run');
  t.fixture.delegate('current', 'worker', '核对图表');
  t.fixture.reachable.lead = false;
  const created = await t.app.cli('worker', 'worker-run', [
    'create', '--title', '图表', '--body', '改配色以提升对比度', '--option', 'a=红', '--option', 'b=蓝', '--recommend', 'b',
  ]);
  expect(created.exitCode).toBe(0);
  const result = t.cli(['confirm']);
  const batch = await t.pending();
  const id = batch.items[0].id;
  t.fixture.reachable.lead = true;
  expect(await (await t.reply(batch.id, [id])).json()).toEqual({ results: [{ id, outcome: 'changed' }] });
  await result;
  expect((await t.app.decisions.readCard(id))?.answer).toBeNull();
});
