import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import type { RunExecutionOutcome } from '@linnlabs/linnkit/contracts';
import { CommandApprovalPendingProjectionV1Schema, type CommandApprovalPendingProjectionV1 } from '@app/schemas/commands';
import { WorkbenchActivitySchema, WorkbenchActivityTotalsSchema, type WorkbenchActivity, type WorkbenchActivityBucket } from '@app/schemas/workbench';
import { createSqliteActionLedger, type ActionActor } from 'src/domains/action-ledger';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { AskTool } from 'src/tools/agent_control/ask/AskTool';
import { createFlowScenario } from '../../../adapters/flow/__test-helpers__/flowScenario';
import { createConversationActivityPorts, SQLiteRunRegistryStore } from '../../../adapters/persistence/run-registry';
import { createWorkbenchPorts } from '../../../adapters/workbench';
import type { ConversationControlRunRecord } from '../../conversation-control';
import type { WorkbenchPorts } from '..';
import { startWorkbenchHttp } from './workbenchHttp';

function createPorts(db: Database.Database, readControlPending: WorkbenchPorts['activity']['approvals']['readControlPending']) {
  const failures: string[] = [];
  const ports = createWorkbenchPorts(db, {
    activity: createConversationActivityPorts(db, { readControlPending }),
    respond: async () => { throw new Error('只读'); }, readMessageTail: async () => { throw new Error('不读消息'); },
    listSchedules: () => [], decisions: { listAwaitingUser: async () => [] }, delegations: { findByConversation: () => null },
    reportFailure: source => { failures.push(source); },
  });
  return { ports, failures };
}

type Http = Awaited<ReturnType<typeof startWorkbenchHttp>>;
async function read(http: Http, from = 0, to = 10_000) {
  const response = await http.request(`/activity?from=${from}&to=${to}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return WorkbenchActivitySchema.parse(await response.json());
}

async function totals(http: Http, from: number, to: number, bucket: WorkbenchActivityBucket, project?: string) {
  const query = new URLSearchParams({ from: String(from), to: String(to), bucket });
  if (project) query.set('project_id', project);
  const response = await http.request(`/activity/totals?${query}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return WorkbenchActivityTotalsSchema.parse(await response.json());
}

it('真实问卷答复接续原运行，工作中从答复起算，结算后两段各自按执行用时还原', async ({ onTestFinished }) => {
  const from = Date.now() - 1000;
  let http: Http;
  const snapshots: WorkbenchActivity[] = [];
  const scenario = await createFlowScenario({
    model: [
      { toolCalls: [{ name: 'ask', arguments: { questions: [{ id: 'city', type: 'text', question: '去哪？' }] } }] },
      { toolCalls: [{ name: 'inspect_work', arguments: {} }] }, { contentChunks: ['已完成'] },
    ],
    productTools: [new AskTool()],
    // 在模型继续工作时观察中间态，不依赖定时器与模型完成速度。
    tools: { inspect_work: async () => { snapshots.push(await read(http, from, from + 86_400_000)); return 'ok'; } },
  });
  onTestFinished(() => scenario.close());
  const { db } = scenario.fixture;
  const run = await scenario.send('安排出行');
  expect(run.status).toBe('awaiting_user');
  const projectId = createProjectLifecycle(db).create({ name: '出行' });
  db.prepare('UPDATE conversations SET project_id=? WHERE conversation_id=?').run(projectId, scenario.conversationId);
  http = await startWorkbenchHttp(createPorts(db, () => []).ports);
  onTestFinished(http.close);
  const waiting = await read(http, from, from + 86_400_000);
  expect(waiting.conversations[0]?.segments).toMatchObject([{ run_id: run.runId, outcome: 'waiting' }]);
  expect((await scenario.respond('台北')).status).toBe('completed');
  const history = await scenario.history();
  const answer = history.find(event => event.type === 'tool_output' && event.tool_name === 'ask');
  expect(answer).toBeDefined();
  expect(snapshots[0]?.conversations[0]?.segments).toMatchObject([
    { outcome: 'waiting' }, { outcome: 'running', run_id: run.runId, started_at: answer?.timestamp, ended_at: null },
  ]);
  const result = await read(http, from, from + 86_400_000);
  const metrics = history.filter(event => event.type === 'run_execution_metrics');
  expect(metrics).toHaveLength(2);
  expect(result.conversations[0]?.segments).toEqual(metrics.map((event, index) => ({
    run_id: run.runId, started_at: event.timestamp - event.duration_ms, ended_at: event.timestamp,
    outcome: index === 0 ? 'waiting' : 'completed', outputs: [],
  })));
});

describe('跨项目工作记录', () => {
  let service: DatabaseService;
  let db: Database.Database;
  let projectId: string;
  let http: Http;
  let pending: CommandApprovalPendingProjectionV1[] | undefined;
  let failures: string[];
  let ports: WorkbenchPorts;

  function conversation(id: string, project: string | null) {
    db.prepare('INSERT INTO conversations(conversation_id, project_id, title, created_at, last_event_at) VALUES (?,?,?,1,1)')
      .run(id, project, `对话 ${id}`);
  }
  function run(id: string, status: ConversationControlRunRecord['status'], input: {
    chat?: string; parent?: string; lane?: string; start?: number; paused?: number; agent?: string;
  } = {}) {
    db.prepare(`INSERT INTO runs(id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts, paused_ts, metadata_json)
      VALUES (?,?,'agent',?,?,?,?,?,?)`).run(id, input.chat ?? 'chat', status, input.parent ?? null,
      input.agent ?? 'default', input.start ?? 10, input.paused ?? null, JSON.stringify({ lane: input.lane ?? 'foreground' }));
  }
  function event(runId: string, type: string, at: number, payload: unknown = {}) {
    db.prepare('INSERT INTO events(id, run_id, type, ts, payload) VALUES (?,?,?,?,?)')
      .run(randomUUID(), runId, type, at, JSON.stringify(payload));
  }
  function metric(id: string, at: number, duration: unknown, outcome: RunExecutionOutcome = 'completed') {
    event(id, 'run_execution_metrics', at, { execution_id: randomUUID(), duration_ms: duration, outcome });
  }

  beforeEach(async () => {
    service = new DatabaseService(':memory:');
    service.initialize();
    db = service.getDb();
    projectId = createProjectLifecycle(db).create({ name: '报告' });
    conversation('chat', projectId);
    pending = [];
    ({ ports, failures } = createPorts(db, () => pending));
    http = await startWorkbenchHttp({ ...ports, now: () => 9000 });
  });
  afterEach(() => { http.close(); service.close(); });

  it('窗口两端都保留整段，等待的空档没有工作，边界上的零时长段只属于起点', async () => {
    run('r', 'completed');
    metric('r', 50, 40, 'awaiting_user');
    metric('r', 140, 50, 'awaiting_user');
    metric('r', 220, 30, 'awaiting_user');
    metric('r', 300, 20);
    run('instant', 'completed', { start: 100 });
    metric('instant', 100, 0);
    const result = await read(http, 100, 200);
    expect(result.conversations[0]?.segments).toMatchObject([
      { started_at: 90, ended_at: 140 }, { started_at: 100, ended_at: 100 }, { started_at: 190, ended_at: 220 },
    ]);
    expect(result.previous_at).toBe(99);
    expect(await read(http, 141, 190)).toMatchObject({ previous_at: 140, conversations: [] });
    expect(await totals(http, 100, 200, 'day')).toMatchObject({ previous_at: 99, rows: [{ work_ms: 50 }] });
    expect(await totals(http, 100, 101, 'day')).toMatchObject({ rows: [{ conversation_count: 1 }] });
  });

  it('从午夜往前翻能看到昨晚的一小时，只有这一段或上一次工作在五天前都不会跳过昨天', async () => {
    const hour = 3_600_000;
    const midnight = new Date(2026, 5, 15).getTime();
    const yesterday = new Date(2026, 5, 14).getTime();
    const earlier = new Date(2026, 5, 10, 12).getTime();
    const end = midnight + hour;
    http.close();
    http = await startWorkbenchHttp({ ...ports, now: () => end });
    run('overnight', 'completed', { start: midnight - hour });
    metric('overnight', end, 2 * hour);
    async function checkPreviousDay(previous: number | null) {
      expect((await read(http, midnight, end)).previous_at).toBe(midnight - 1);
      expect((await totals(http, midnight, end, 'day')).previous_at).toBe(midnight - 1);
      expect(await read(http, yesterday, midnight)).toMatchObject({
        previous_at: previous, conversations: [{ segments: [{ run_id: 'overnight' }] }],
      });
      expect(await totals(http, yesterday, midnight, 'day')).toMatchObject({
        previous_at: previous, rows: [{ work_ms: hour }],
      });
    }
    await checkPreviousDay(null);
    run('earlier', 'completed', { start: earlier - hour });
    metric('earlier', earlier, hour);
    await checkPreviousDay(earlier);
    expect((await read(http, midnight - hour, end)).previous_at).toBe(earlier);
  });

  it('首次执行尚未产出事件仍从登记时刻开始，暂停意图未收口时仍在工作', async () => {
    run('new', 'running', { start: 90 });
    conversation('stopping', projectId);
    run('pausing', 'paused', { start: 110, chat: 'stopping' });
    event('pausing', 'thought', 130);
    const result = await read(http, 500, 600);
    expect(result.previous_at).toBe(499);
    expect((await totals(http, 9500, 10000, 'day')).previous_at).toBe(9000);
    expect(result.conversations.flatMap(item => item.segments)).toMatchObject([
      { run_id: 'pausing', started_at: 110, ended_at: null, outcome: 'running' },
      { run_id: 'new', started_at: 90, ended_at: null, outcome: 'running' },
    ]);
  });

  it('强退恢复只到最后一条事实，续跑后强退也不把前面的等待补进来，无事件不造段', async () => {
    run('crash', 'running');
    event('crash', 'user_input', 10);
    event('crash', 'thought', 35);
    run('empty', 'running');
    run('resumed', 'running', { start: 40 });
    metric('resumed', 65, 20, 'awaiting_user');
    event('resumed', 'tool_output', 500);
    event('resumed', 'thought', 550);
    const supervisor = new runSupervisor.DefaultRunSupervisor({ registryStore: new SQLiteRunRegistryStore(db), now: () => 8000 });
    await supervisor.recoverOnBoot();
    expect(ports.loadRun('crash')).toMatchObject({ status: 'failed', updatedAt: 8000 });
    expect((await read(http)).conversations[0]?.segments).toMatchObject([
      { run_id: 'crash', started_at: 10, ended_at: 35, outcome: 'interrupted' },
      { run_id: 'resumed', started_at: 45, ended_at: 65, outcome: 'waiting' },
      { run_id: 'resumed', started_at: 500, ended_at: 550, outcome: 'interrupted' },
    ]);
    expect(await read(http, 551, 8500)).toMatchObject({ previous_at: 550, conversations: [] });
    expect((await totals(http, 8500, 9000, 'week')).previous_at).toBe(550);
  });

  it('只给未删除项目的前台根，失败、取消和已收口暂停算中断', async () => {
    conversation('inbox', null);
    const deleted = createProjectLifecycle(db).create({ name: '移除' });
    conversation('old', deleted);
    db.prepare('UPDATE projects SET deleted_at=50 WHERE id=?').run(deleted);
    run('r', 'failed');
    metric('r', 20, 10, 'failed');
    run('cancel', 'cancelled', { start: 30 });
    metric('cancel', 45, 15, 'cancelled');
    run('pause', 'paused', { paused: 90, start: 60, agent: 'research_v1' });
    event('pause', 'thought', 85);
    run('aux', 'completed', { lane: 'auxiliary' });
    run('child', 'completed', { parent: 'r' });
    run('none', 'completed', { chat: 'inbox' });
    run('deleted', 'completed', { chat: 'old' });
    for (const id of ['aux', 'child', 'none', 'deleted']) metric(id, 100, 90);
    expect((await read(http)).conversations).toMatchObject([{
      conversation_id: 'chat', project_id: projectId, agent_id: 'research_v1',
      segments: [{ run_id: 'r', outcome: 'interrupted' }, { run_id: 'cancel', outcome: 'interrupted' },
        { run_id: 'pause', ended_at: 85, outcome: 'interrupted' }],
    }]);
  });

  it('产出随整段返回，子运行的账归根，用户批准、标签、等待期、已删除与移走的文档不混入', async () => {
    run('root', 'completed');
    metric('root', 100, 80, 'awaiting_user');
    metric('root', 700, 100);
    run('child', 'completed', { parent: 'root' });
    const workspace = new WorkspaceService(db);
    const document = (name: string) => workspace.createNode({ type: 'document', projectId, name, parentId: null }).id;
    const draft = document('草稿.md');
    const gone = document('废弃.md');
    const moved = document('移走.md');
    const other = document('其他.md');
    let at = 0;
    const ledger = createSqliteActionLedger(db, { now: () => at });
    const root = { kind: 'run', runId: 'root', rootRunId: 'root', parentRunId: null, conversationId: 'chat', toolCallId: null } as const;
    function write(time: number, documentId: string, action: 'create' | 'update' | 'tag', who: ActionActor = root) {
      at = time;
      ledger.recorderFor(who, 'coarse').record({ projectId, documentId, documentType: 'document', action,
        authorRunId: who.kind === 'user' ? 'root' : undefined });
    }
    write(20, draft, 'create');
    write(35, draft, 'update');
    write(40, gone, 'create');
    write(45, moved, 'create');
    write(60, other, 'update', { kind: 'user' });
    write(80, other, 'tag');
    write(250, other, 'create');
    write(670, draft, 'update', { ...root, kind: 'subrun', runId: 'child', parentRunId: 'root' });
    write(700, draft, 'update', { ...root, kind: 'subrun', runId: 'child', parentRunId: 'root' });
    workspace.deleteNode(gone);
    transferWorkspaceNode({ db, nodeId: moved, targetProjectId: createProjectLifecycle(db).create({ name: '其他项目' }) });
    expect((await totals(http, 50, 650, 'day')).rows).toMatchObject([{ work_ms: 100, output_count: 0 }]);
    expect((await totals(http, 20, 701, 'day')).rows).toMatchObject([{
      output_count: 1, cells: [{ output_count: 1, outputs: [{ title: '草稿.md' }] }],
    }]);
    const result = await read(http, 50, 650);
    expect(result.unavailable).toEqual([]);
    expect(result.conversations[0]?.segments.map(s => s.outputs)).toEqual([
      [{ document_node_id: draft, title: '草稿.md', document_type: 'document', action: 'created' }],
      [{ document_node_id: draft, title: '草稿.md', document_type: 'document', action: 'updated' }],
    ]);
  });

  it('续跑时前段已在窗口外，子运行等命令批准时只算到请求时刻，审批不可读时不冒认运行中', async () => {
    run('r', 'running');
    run('child', 'running', { parent: 'r' });
    metric('r', 20, 10, 'awaiting_user');
    event('r', 'tool_output', 400);
    event('r', 'tool_call_decision', 450);
    pending = [CommandApprovalPendingProjectionV1Schema.parse({
      protocol_version: 1, kind: 'command_approval_pending_projection', conversation_id: 'chat',
      approval_request_id: 'command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21', agent_run_id: 'child',
      origin_tool_call_id: 'tool', command_execution_id: 'command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21',
      command: 'echo private-command', cwd: '/private/location', description: '执行命令',
      reasons: [{ type: 'fixed_risk_rule', rule_id: 'macos.delete.file', category: 'delete' }],
      available_choices: ['allow_once', 'deny'], requested_at_ms: 500, status: 'awaiting_reply',
    })];
    const result = await read(http, 100, 1000);
    expect(result.conversations[0]?.segments).toEqual([
      { run_id: 'r', started_at: 400, ended_at: 500, outcome: 'waiting', outputs: [] },
    ]);
    expect(JSON.stringify(result)).not.toContain('private');
    expect((await totals(http, 501, 600, 'day')).previous_at).toBe(500);
    pending = pending.map(item => ({ ...item, status: 'processing' }));
    expect((await read(http, 100, 1000)).conversations[0]?.segments).toMatchObject([
      { started_at: 400, ended_at: null, outcome: 'running' },
    ]);
    expect((await read(http, 9001, 9999)).conversations).toEqual([]);
    pending = undefined;
    const degraded = await read(http);
    expect(degraded.unavailable).toEqual(['approvals']);
    expect(degraded.conversations[0]?.segments).toMatchObject([{ started_at: 10, ended_at: 20, outcome: 'waiting' }]);
  });

  it('时长缺失或非法的结算不能从整轮起点重算，合法的其他执行仍然返回', async () => {
    run('r', 'completed');
    metric('r', 30, 20, 'awaiting_user');
    for (const duration of [undefined, '15', true, null, -1, 200]) metric('r', 100, duration);
    expect((await read(http)).conversations[0]?.segments).toMatchObject([{ started_at: 10, ended_at: 30 }]);
    expect((await totals(http, 101, 200, 'day', projectId)).previous_at).toBe(30);
  });

  it('项目按最近有工作的格子和总用时排序，展开后的上一条只在本项目查找', async () => {
    const hour = 3_600_000;
    const start = new Date(2026, 9, 6).getTime();
    const short = createProjectLifecycle(db).create({ name: '短任务' });
    const older = createProjectLifecycle(db).create({ name: '上一格' });
    conversation('short', short);
    conversation('older', older);
    for (const [chat, end, duration] of [['older', 2, 2], ['chat', 4, 1], ['short', 5, 0.5]] as const) {
      run(chat, 'completed', { chat, start: start + (end - duration) * hour });
      metric(chat, start + end * hour, duration * hour);
    }
    const view = await totals(http, start, start + 6 * hour, 'three_hours');
    expect(view.rows.map(row => row.id)).toEqual([projectId, short, older]);
    const next = await totals(http, start + 6 * hour, start + 7 * hour, 'three_hours', older);
    expect(next).toMatchObject({ rows: [], previous_at: start + 2 * hour });
  });

  it('一周三百多段对话完整返回，展开项目只取用时最长的一百行', async () => {
    createWorkspaceWriteTransaction(db, () => {
      for (let i = 0; i <= 310; i++) {
        conversation(`c${i}`, projectId);
        run(`r${i}`, 'completed', { chat: `c${i}` });
        metric(`r${i}`, 100 + i, 10);
      }
      run('earliest', 'completed', { chat: 'c310' });
      metric('earliest', 20, 10);
    })();
    const result = await read(http, 0, 7 * 86_400_000);
    expect(result.truncated).toBe(false);
    expect(result.conversations).toHaveLength(311);
    expect(result.conversations[0]?.segments.map(segment => segment.run_id)).toEqual(['earliest', 'r310']);
    const expanded = await totals(http, 0, 1000, 'day', projectId);
    expect(expanded.row_count).toBe(311);
    expect(expanded.rows).toHaveLength(100);
    expect(expanded.rows[0]).toMatchObject({ id: 'c310', title: '对话 c310', work_ms: 20 });
  });

  it('跨午夜、隔日续跑、正在工作和等待批准，周月年汇总与逐日清单裁剪相加一致', async () => {
    const day = (offset: number, hour = 0) => new Date(2026, 2, 5 + offset, hour).getTime();
    const hour = 3_600_000;
    const now = day(6, 12);
    http.close();
    http = await startWorkbenchHttp({ ...ports, now: () => now });
    run('ask', 'completed', { start: day(0, 23) });
    metric('ask', day(1, 1), 2 * hour, 'awaiting_user');
    metric('ask', day(4, 12), hour);
    conversation('live', projectId);
    run('live', 'running', { chat: 'live', start: day(6, 10) });
    conversation('approval', projectId);
    run('approval', 'running', { chat: 'approval', start: day(5, 8) });
    pending = [CommandApprovalPendingProjectionV1Schema.parse({
      protocol_version: 1, kind: 'command_approval_pending_projection', conversation_id: 'approval',
      approval_request_id: 'command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21', agent_run_id: 'approval',
      origin_tool_call_id: 'tool', command_execution_id: 'command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21',
      command: 'echo test', cwd: '/tmp', description: '执行命令',
      reasons: [{ type: 'fixed_risk_rule', rule_id: 'macos.delete.file', category: 'delete' }],
      available_choices: ['allow_once', 'deny'], requested_at_ms: day(5, 9), status: 'awaiting_reply',
    })];
    expect((await read(http, day(5), day(6))).previous_at).toBe(day(4, 12));
    expect((await totals(http, day(5), day(6), 'week', projectId)).previous_at).toBe(day(4, 12));
    expect((await read(http, day(0), day(1))).previous_at).toBeNull();
    let sum = 0;
    for (let i = 0; i < 365; i++) {
      const result = await read(http, day(i), day(i + 1));
      for (const segment of result.conversations.flatMap(item => item.segments)) {
        sum += Math.min(day(i + 1), segment.ended_at ?? now) - Math.max(day(i), segment.started_at);
      }
      const bucket = i === 6 ? 'three_hours' : i === 30 ? 'day' : i === 364 ? 'week' : null;
      if (!bucket) continue;
      const view = await totals(http, day(0), day(i + 1), bucket);
      expect(sum).toBe(6 * hour);
      expect(view).toMatchObject({ previous_at: null, rows: [{ id: projectId, title: '报告', running: true,
        work_ms: sum, last_worked_at: now, conversation_count: 3 }] });
      expect(view.rows[0]?.cells.reduce((total, cell) => total + cell.work_ms, 0)).toBe(sum);
      if (bucket === 'week') expect(view.edges.slice(0, 3)).toEqual([day(0), day(4), day(11)]);
      if (bucket === 'day') expect(view.edges).toEqual(Array.from({ length: 32 }, (_, d) => day(d)));
      if (bucket === 'three_hours') expect(view.edges).toEqual(Array.from({ length: 57 }, (_, n) => day(0, n * 3)));
    }
  });

  it('秋季换时仍在本地三点切格，零时长有计数，文档逐格取最近四份并在整行去重', async () => {
    const time = (hour: number) => new Date(2026, 10, 1, hour).getTime();
    run('r', 'completed', { start: time(0) });
    metric('r', time(4), time(4) - time(0));
    metric('r', time(6), 0);
    const workspace = new WorkspaceService(db);
    let at = time(0);
    const ledger = createSqliteActionLedger(db, { now: () => at });
    const recorder = ledger.recorderFor({ kind: 'run', runId: 'r', rootRunId: 'r', parentRunId: null,
      conversationId: 'chat', toolCallId: null }, 'coarse');
    for (let i = 0; i < 5; i++) {
      const documentId = workspace.createNode({ type: 'document', projectId, name: `${i}.md`, parentId: null }).id;
      at = time(0) + i;
      recorder.record({ projectId, documentId, documentType: 'document', action: 'create' });
      if (i === 4) {
        at = time(3);
        recorder.record({ projectId, documentId, documentType: 'document', action: 'update' });
      }
    }
    const view = await totals(http, time(0), time(7), 'three_hours');
    expect(view.edges).toEqual([time(0), time(3), time(6), time(7)]);
    expect(view.rows).toMatchObject([{ output_count: 5, cells: [
      { work_ms: time(3) - time(0), output_count: 5, outputs: [4, 3, 2, 1].map(i => ({ title: `${i}.md` })) },
      { output_count: 1, outputs: [{ title: '4.md' }] }, { conversation_count: 1, work_ms: 0 },
    ] }]);
  });

  it('2000 段是所有对话合计上限，按最近活动保留，对话内从早到晚读', async () => {
    conversation('second', projectId);
    createWorkspaceWriteTransaction(db, () => {
      for (let i = 0; i <= 2000; i++) {
        run(`r${i}`, 'completed', { chat: i % 2 ? 'chat' : 'second', start: 10 + 2 * i });
        metric(`r${i}`, 11 + 2 * i, 1);
      }
    })();
    const result = await read(http);
    expect(result.truncated).toBe(true);
    expect(result.conversations.map(c => c.segments.length)).toEqual([1000, 1000]);
    expect(result.conversations[0]?.segments[0]?.run_id).toBe('r2');
    expect(result.conversations[0]?.segments[999]?.run_id).toBe('r2000');
    expect((await read(http, 12)).truncated).toBe(false);
    expect((await totals(http, 0, 5000, 'week')).rows[0]?.work_ms).toBe(2001);
  });

  it('非法窗口拒绝，刚好 31 天有效', async () => {
    const month = 31 * 86_400_000;
    for (const query of ['to=1', 'from=0', 'from=&to=1', 'from=0&to=1&to=2', 'from=-1&to=1', 'from=1&to=1',
      'from=2&to=1', 'from=0&to=1.5', 'from=1e2&to=120', 'from=9007199254740991&to=9007199254740992',
      `from=0&to=${month + 1}`]) {
      const response = await http.request(`/activity?${query}`);
      expect(response.status, query).toBe(400);
      expect(await response.json()).toEqual({ code: 'workbench.invalid_request' });
    }
    expect((await read(http, 0, month)).truncated).toBe(false);
    for (const query of ['bucket=hour&to=1', `bucket=three_hours&to=${month}`, 'bucket=week&to=1&project_id=']) {
      const invalid = await http.request(`/activity/totals?from=0&${query}`);
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toEqual({ code: 'workbench.invalid_request' });
    }
  });

  it('账本不可读只缺产出，运行不可读则整体失败，异常不离开 Host', async () => {
    run('r', 'completed');
    metric('r', 50, 30);
    const fail = (): never => { throw new Error('private database details'); };
    http.close();
    http = await startWorkbenchHttp({ ...ports, readRunOutputs: fail, readWindowOutputs: fail });
    const degraded = await read(http);
    expect(failures).toEqual(['progress']);
    expect(degraded.unavailable).toEqual(['progress']);
    expect(degraded.conversations[0]?.segments).toMatchObject([{ run_id: 'r', outputs: [] }]);
    expect(await totals(http, 0, 100, 'day')).toMatchObject({ unavailable: ['progress'], rows: [{ work_ms: 30, output_count: 0 }] });
    http.close();
    http = await startWorkbenchHttp({ ...ports, runs: { ...ports.runs, readActivityMetrics: fail } });
    const broken = await http.request('/activity?from=0&to=100');
    expect(broken.status).toBe(500);
    expect((await http.request('/activity/totals?from=0&to=100&bucket=week')).status).toBe(500);
    expect(await broken.json()).toEqual({ code: 'workbench.read_failed' });
  });
});
