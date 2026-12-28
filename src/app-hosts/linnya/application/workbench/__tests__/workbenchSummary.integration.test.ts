import { prepareProgressCli } from '../../core-cli/orchestration/prepareProgressCli';
import { startWorkbenchHttp } from './workbenchHttp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunIdSchema, ToolCallIdSchema, type AgentSpec } from '@linnlabs/linnkit/contracts';
import { execution, graph, runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import { ConversationUiMessageSchema } from '@app/schemas';
import { parseCommandApprovalRequest } from '@app/schemas/commands';
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { ProjectWorkItems } from '@linnya/plugin-host-contract/backend/projectWorkItems';
import { createSqliteActionLedger } from 'src/domains/action-ledger';
import { MarkdownDocumentService, writeMarkdownDocumentFromText } from 'src/domains/markdown';
import { createProjectLifecycle } from 'src/domains/projects';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createCommandApprovalHost } from '../../../adapters/commands/approval-host';
import { SqliteExecutionCommit } from '../../../adapters/persistence/execution-commit';
import { SQLiteEventStore } from '../../../adapters/persistence/event-store';
import { createConversationActivityPorts, SQLiteRunRegistryStore } from '../../../adapters/persistence/run-registry';
import { createSqliteInbox } from '../../../adapters/persistence/inbox/sqliteInbox';
import { createSqliteScheduledTasks } from '../../../adapters/persistence/scheduled-tasks/sqliteScheduledTasks';
import { connectWorkbenchSources, createWorkbenchPorts } from '../../../adapters/workbench';
import { changeProjectStatus, designateProgressDocument, ProgressDocumentUnavailableError, readWorkbenchSummary, type WorkbenchPorts } from '..';

const agentSpec: AgentSpec = {
  id: 'default', version: '1.0.0', role: 'agent', capabilities: ['agent'], tools: [], contextPolicy: { profileId: 'agent' },
};
const COUNTS = { triage: 0, todo: 2, doing: 1, review: 1, done: 4, uncategorized: 0 };

let service: DatabaseService;
let supervisor: runSupervisor.DefaultRunSupervisor;
let approvals: ReturnType<typeof createCommandApprovalHost>;
let workspace: WorkspaceService;
let projectId: string;
let otherId: string;
let failures: string[];
let workItems: WorkbenchPorts['workItems'];
const noReview = () => ({ kind: 'not_found' } as const);
let messages: ReturnType<typeof questionMessage>[];

beforeEach(async () => {
  service = new DatabaseService(':memory:');
  service.initialize();
  const db = service.getDb();
  supervisor = new runSupervisor.DefaultRunSupervisor({ registryStore: new SQLiteRunRegistryStore(db) });
  approvals = createCommandApprovalHost();
  approvals.setControlEndpointAvailable(true);
  workspace = new WorkspaceService(db);
  const projects = createProjectLifecycle(db);
  projectId = projects.create({ name: '季度报告' });
  otherId = projects.create({ name: '新官网' });
  failures = [];
  messages = [];
  workItems = () => [{ readHandled: () => [], review: noReview, read: ids => ids.map(id => ({ projectId: id, state: 'no_source' })) }];
  await addConversation('talk', '整理访谈', projectId);
});

afterEach(async () => {
  approvals.endOwner();
  await supervisor.drain({ timeoutMs: 100 });
  service.close();
});

async function addConversation(id: string, title: string, project: string) {
  await new SQLiteEventStore(service.getDb()).ensureConversation(id, [], undefined);
  service.getDb().prepare('UPDATE conversations SET title = ?, project_id = ?, last_event_at = 5 WHERE conversation_id = ?').run(title, project, id);
}

function ports(overrides: Partial<WorkbenchPorts> = {}): WorkbenchPorts {
  const db = service.getDb();
  return {
    ...createWorkbenchPorts(db, {
      respond: async () => { throw new Error('场景不应恢复运行'); },
      activity: createConversationActivityPorts(db, approvals),
      readMessageTail: async conversationId => ({
        status: 'ready', conversation_id: conversationId, messages, has_more_before: false, has_more_after: false, revision: 1,
      }),
      listSchedules: () => createSqliteScheduledTasks(db).list(),
      decisions: { listAwaitingUser: async () => [] },
      delegations: { findByConversation: () => null },
      reportFailure: source => { failures.push(source); },
    }),
    workItems: () => workItems(),
    ...overrides,
  };
}

async function read(overrides?: Partial<WorkbenchPorts>, project = projectId) {
  const summary = await readWorkbenchSummary(ports(overrides));
  const found = summary.projects.find(item => item.project_id === project);
  if (!found) throw new Error('项目不在汇总里');
  return { summary, project: found };
}

async function startRun(id: string, input: { parent?: string; conversation?: string; metadata?: Record<string, unknown> } = {}) {
  // 同一段对话的两次运行不会落在同一毫秒；测试跑得太快时等到下一毫秒，“最近一次”才有确定答案。
  const previous = Date.now();
  while (Date.now() === previous) await new Promise<void>(resolve => { setImmediate(resolve); });
  const handle = await supervisor.registerRun({
    runId: RunIdSchema.parse(id), conversationId: input.conversation ?? 'talk', agentSpec, request: { query: 'fixture' },
    ...(input.parent ? { parentRunId: RunIdSchema.parse(input.parent) } : {}),
    eventBus: new execution.EventBus(`event-${id}`), eventStore: new graph.MemoryEventStore(),
    costCollector: { snapshot: () => ({ tokensInput: 0, tokensOutput: 0, latencyMs: 0 }) },
    metadata: { lane: 'foreground', executionId: `execution-${id}`, turnId: `turn-${id}`, ...input.metadata },
  });
  await handle.markRunning();
  return handle;
}

/** 走正式的执行断点提交：给出正在执行的工具；空数组表示都做完了。 */
async function commitStep(runId: string, calls: readonly { id: string; name: string; args: Record<string, unknown> }[]) {
  await new SqliteExecutionCommit(service.getDb()).forExecution(runId, `execution-${runId}`)({
    checkpointKey: runId,
    events: [],
    checkpoint: {
      nodeId: calls.length > 0 ? 'tool' : 'llm', revision: 1, executionStatus: calls.length > 0 ? 'executing' : 'ready',
      local: calls.length === 0 ? {} : {
        executingToolCallIds: calls.map(call => ToolCallIdSchema.parse(call.id)),
        pendingToolCalls: calls.map(call => ({
          id: ToolCallIdSchema.parse(call.id), type: 'function' as const,
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        })),
      },
    },
  });
}

function questionMessage(runId: string) {
  return ConversationUiMessageSchema.parse({
    message_id: 'message-1', conversation_id: 'talk', turn_id: 'turn-1', sort_seq: 1, timestamp: 1, content: null,
    merge_key: 'tool:1', presentation: null, run_id: runId, role: 'assistant', message_type: 'tool_calls',
    payload: {
      tool_call_id: 'ask-1', tool_name: 'ask', status: 'loading', phase: 'update', started_at: 1,
      data: {
        questionnaireId: 'q', allowSkip: true, submitLabel: '提交',
        questions: [
          { id: 'a', type: 'text', question: '报告写给谁看？' },
          { id: 'b', type: 'text', question: '什么时候交？' },
        ],
      },
      interaction: { status: 'active', interactionId: 'question-1', runId, checkpointRevision: 1, resumeToken: 'token' },
    },
  });
}

const askInteraction = {
  interaction: { interactionId: 'question-1', toolCallId: ToolCallIdSchema.parse('ask-1'), checkpointRevision: 1, resumeToken: 'token' },
  eventId: 'question-event',
};

function requestApproval(runId: string, toolCallId: string, suffix: string, description?: string) {
  const identity = {
    conversation_id: 'talk', agent_run_id: runId, origin_tool_call_id: toolCallId,
    command_execution_id: `command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${suffix}`,
    owner_generation_id: 'command_owner_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2b', created_at_ms: 1,
  };
  const request = parseCommandApprovalRequest({
    protocol_version: 1, kind: 'command_approval_request',
    approval_request_id: `command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${suffix}`,
    proposal: {
      protocol_version: 1, kind: 'shell_command_proposal', identity, command: 'rm -rf secret-folder', cwd: '/tmp', description,
      permission: { protocol_version: 1, kind: 'command_permission_snapshot', identity, base_level: 'standard',
        effective_level: 'standard', grant_source: 'global_setting', internal_data_access: 'allowed' },
    },
    reasons: [{ type: 'fixed_risk_rule', rule_id: 'macos.delete.file', category: 'delete' }],
    available_choices: ['allow_once', 'deny'], requested_at_ms: 2,
  });
  void approvals.request({ request });
  return request.approval_request_id;
}

describe('正在发生', () => {
  it('同步子任务带着父运行单列；工具做完后不再当成正在做；命令原文和完整参数不出现在结果里', async () => {
    await startRun('root');
    await startRun('child', { parent: 'root' });
    await commitStep('root', [{ id: 'c1', name: 'subagent', args: { instructions: '内部指令' } }]);
    await commitStep('child', [{ id: 'c2', name: 'read_file', args: { locator: 'workspace:/资料/访谈记录.md' } }]);
    const busy = (await read()).project.running;
    expect(busy.map(run => [run.run_id, run.parent_run_id])).toEqual(expect.arrayContaining([['root', null], ['child', 'root']]));
    expect(busy.find(run => run.run_id === 'child')?.step).toMatchObject({ tool_name: 'read_file', target: '访谈记录.md' });
    expect(busy.find(run => run.run_id === 'root')).toMatchObject({
      conversation_title: '整理访谈', agent_id: null, trigger: 'user', step: { tool_name: 'subagent', target: null },
    });

    await commitStep('child', [{ id: 'c3', name: 'shell', args: { command: 'curl https://secret.example', description: '下载公开数据' } }]);
    const shell = await read();
    expect(shell.project.running.find(run => run.run_id === 'child')?.step)
      .toMatchObject({ tool_name: 'shell', description: '下载公开数据', target: null });
    expect(JSON.stringify(shell.summary)).not.toContain('secret.example');
    expect(JSON.stringify(shell.summary)).not.toContain('内部指令');

    await commitStep('child', [{ id: 'c4', name: 'read_file', args: { locator: 'file:///tmp/完成100%.md' } }]);
    const malformed = await read();
    expect(malformed.summary.unavailable).toEqual([]);
    expect(malformed.project.running.find(run => run.run_id === 'child')?.step).toMatchObject({ tool_name: 'read_file', target: null });

    for (const description of ['两行\n用途', '隐藏\u202e方向', '长'.repeat(201)]) {
      await commitStep('child', [{ id: 'c4', name: 'shell', args: { command: 'echo ok', description } }]);
      expect((await read()).project.running.find(run => run.run_id === 'child')?.step?.description).toBeNull();
    }

    await commitStep('child', []);
    expect((await read()).project.running.find(run => run.run_id === 'child')?.step).toBeNull();
  });

  it('外部入口、派出去的对话能看出来源；派单那轮以外的运行仍算用户自己的，但保留是谁派的', async () => {
    await addConversation('delegated', '查竞品', otherId);
    const dispatched = await startRun('dispatched', { conversation: 'delegated' });
    await startRun('outside', { metadata: { externalSender: { client: 'codex' } } });
    const delegations: WorkbenchPorts['delegations'] = {
      findByConversation: id => id !== 'delegated' ? null : {
        id: 'd', project_id: otherId, title: '查竞品', agent_id: 'default', lead_conversation_id: 'talk', conversation_id: id, created_at: 1,
        dispatches: [{ request_id: 'r', kind: 'start', created_at: 1, state: 'started', run_id: 'dispatched', failure: null }],
      },
    };
    const lead = { conversation_id: 'talk', conversation_title: '整理访谈' };
    const { summary, project } = await read({ delegations });
    expect(project.running[0]?.trigger).toBe('external');
    // 对话属于哪个项目就归哪个项目，与派它的对话无关。
    expect(summary.projects.find(item => item.project_id === otherId)?.running)
      .toMatchObject([{ run_id: 'dispatched', trigger: 'delegated', delegated_by: lead }]);

    await dispatched.markCompleted();
    await startRun('follow-up', { conversation: 'delegated' });
    expect((await read({ delegations }, otherId)).project.running).toMatchObject([{ run_id: 'follow-up', trigger: 'user', delegated_by: lead }]);
  });
});

describe('需要你', () => {
  it('其他工具的确认仍列在待办里，但不能从问卷入口读取参数', async ({ onTestFinished }) => {
    const root = await startRun('root');
    const question = questionMessage('root');
    if (question.message_type !== 'tool_calls') throw new Error('场景需要工具消息');
    messages = [ConversationUiMessageSchema.parse({
      ...question, payload: { ...question.payload, tool_name: 'confirm', data: { title: '确认变更' } },
    })];
    await root.markAwaitingUser(askInteraction);
    expect((await read()).project.needs).toMatchObject([{ kind: 'question', question_count: null }]);
    const http = await startWorkbenchHttp(ports());
    onTestFinished(http.close);
    const result = await http.request('/questions/root');
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ code: 'workbench.question_closed' });
  });

  it('子任务等批准、主运行等回答时两件都列；一份问卷算一件；批准后只剩提问', async () => {
    const root = await startRun('root');
    await startRun('child', { parent: 'root' });
    await commitStep('child', [{ id: 'c1', name: 'shell', args: { command: 'rm -rf secret-folder', description: '过时的用途' } }]);
    const approvalId = requestApproval('child', 'c1', '1', '清理旧草稿');
    messages = [questionMessage('root')];
    await root.markAwaitingUser(askInteraction);

    const { summary, project } = await read();
    expect(project.needs).toHaveLength(2);
    expect(project.needs).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'approval', id: approvalId, run_id: 'child', description: '清理旧草稿', reason: 'delete' }),
      expect.objectContaining({ kind: 'question', id: 'question-1', title: '报告写给谁看？', question_count: 2 }),
    ]));
    expect(summary.attention_count).toBe(2);
    expect(JSON.stringify(summary)).not.toContain('secret-folder');
    expect(project.running.every(run => run.step === null)).toBe(true);

    approvals.submitControlReply({ conversationId: 'talk', runId: 'child', approvalRequestId: approvalId, choice: 'deny' });
    expect((await read()).project.needs.map(need => need.kind)).toEqual(['question']);
  });

  it('决策、提问、任务各按自己的来源计一次；卡着 Agent 的排在任务前，待办多的项目排在前面', async () => {
    const root = await startRun('root');
    messages = [questionMessage('root')];
    await root.markAwaitingUser(askInteraction);
    const card: PendingDecision = {
      id: 'card', conversation_id: 'talk', project_id: projectId, run_id: 'root', created_at: 3, status: 'open', responsible: 'user', external_sender: null, agent_id: null,
      title: '先做哪一版', recommended_label: '先做精简版', forward: null,
    };
    workItems = () => [{ readHandled: () => [], review: noReview, read: ids => ids.map(id => ({
      projectId: id, state: 'ready', sourceCount: 1, counts: COUNTS, overdueCount: 1, dueSoonCount: 2, completedCount: 3,
      needs: [{ recordId: `row-${id}`, documentId: 'table', title: '第一章', cause: 'review', note: '写完了', since: 1, revision: 5, deliverables: [] }],
    })) }];
    const { summary, project } = await read({ decisions: { listAwaitingUser: async () => [card] } });
    expect(project.needs.map(need => need.kind)).toEqual(['question', 'decision', 'task']);
    expect(project.tasks).toEqual({ state: 'ready', table_count: 1, counts: COUNTS, overdue_count: 1, due_soon_count: 2, completed_count: 3 });
    expect(summary.projects[0]?.project_id).toBe(projectId);
    expect(summary.attention_count).toBe(summary.projects.reduce((total, item) => total + item.needs.length, 0));
  });
});

describe('来源隔离', () => {
  it('没有任务表、任务插件没启用、读取失败三种情况分得开', async () => {
    const none = await read();
    expect([none.project.tasks.state, none.summary.unavailable]).toEqual(['no_table', []]);
    workItems = () => [];
    const unused = await read();
    expect([unused.project.tasks.state, unused.summary.unavailable]).toEqual(['no_table', []]);
    const inactiveTaskPlugins = () => new Map([[projectId, { name: '任务表', installed: false }]]);
    const disabled = await read({ inactiveTaskPlugins });
    expect([disabled.project.tasks, disabled.summary.unavailable]).toEqual([{ state: 'plugin_off', plugin_name: '任务表', installed: false }, []]);
    expect(disabled.summary.projects.find(project => project.project_id === otherId)?.tasks.state).toBe('no_table');
    workItems = () => [{ readHandled: () => [], review: noReview, read() { throw new Error('broken'); } }];
    const broken = await read();
    expect([broken.project.tasks.state, broken.summary.unavailable]).toEqual(['unavailable', ['tasks']]);
  });

  it('一个来源读不到只标出它自己；提问读不到时同一对话的运行和审批照常', async () => {
    const root = await startRun('root');
    await startRun('child', { parent: 'root' });
    await commitStep('child', [{ id: 'c1', name: 'shell', args: { command: 'rm x' } }]);
    requestApproval('child', 'c1', '2');
    await root.markAwaitingUser(askInteraction);
    const { summary, project } = await read({
      readMessageTail: async id => ({ status: 'preparing', conversation_id: id }),
      listSchedules: () => { throw new Error('broken'); },
    });
    expect([...summary.unavailable].sort()).toEqual(['questions', 'schedules']);
    expect(failures.sort()).toEqual(['questions', 'schedules']);
    expect(project.needs.map(need => need.kind)).toEqual(['approval']);
    expect(project.running).toHaveLength(2);
  });

  it('审批端口不可用时说没读到，不当成没有待批准', async () => {
    await startRun('root');
    approvals.setControlEndpointAvailable(false);
    const { summary, project } = await read();
    expect(summary.unavailable).toEqual(['approvals']);
    expect(project.running[0]?.activity.state).toBe('unavailable');
  });
});

describe('异常', () => {
  it('失败和中断提示原因代码；用户自己停掉的、已经重新做完的不提示', async () => {
    await (await startRun('broken')).markFailed({ errorCode: 'model_error', message: '原始错误', recoverable: false });
    expect((await read()).project).toMatchObject({
      notices: [{ kind: 'run_failed', id: 'broken', title: '整理访谈', reason: 'model_error', conversation_id: 'talk' }], needs: [],
    });
    await (await startRun('abandoned')).markFailed({ errorCode: 'RUN_ABANDONED', message: '进程退出', recoverable: false });
    expect((await read()).project.notices).toMatchObject([{ kind: 'run_interrupted', id: 'abandoned' }]);
    await (await startRun('stopped')).cancel({ reason: 'user_cancel' });
    expect((await read()).project.notices).toEqual([]);
    await (await startRun('again')).markFailed({ errorCode: 'model_error', message: '', recoverable: false });
    await (await startRun('finished')).markCompleted();
    expect((await read()).project.notices).toEqual([]);
  });

  it('系统替用户暂停的定时任务要提示，用户自己停的不提示', async () => {
    const db = service.getDb();
    const insert = db.prepare(`INSERT INTO scheduled_tasks (id, project_id, name, prompt, agent, schedule_kind, cron_expr, schedule_json, missed_policy,
      permission_level, enabled, paused_reason, unviewed_since_at, checked_through_at, created_by_kind, created_at, updated_at)
      VALUES (?, ?, ?, '', 'default', 'daily', '0 9 * * *', '{"kind":"daily","time":"09:00"}', 'skip', 'read_only', 0, ?, 1, 1, 'user', 1, 7)`);
    insert.run('failed-task', projectId, '每日早报', 'failures');
    insert.run('own-choice', projectId, '周报', 'user');
    expect((await read()).project.notices).toEqual([{
      kind: 'schedule_paused', id: 'failed-task', at: 7, title: '每日早报', reason: 'failures',
      conversation_id: null, scheduled_task_id: 'failed-task',
    }]);
  });
});

describe('项目进展', () => {
  function createDocument(name: string, text: string) {
    const node = workspace.createNode({ type: 'document', projectId, name, parentId: null });
    new MarkdownDocumentService(service.getDb()).createDocument(node.id, {
      type: 'doc',
      content: [{ type: 'rootBlock', attrs: { id: `${node.id}-b1` }, content: [{
        type: 'baseBlock', attrs: { id: `${node.id}-b1-inner`, blockType: 'base' }, content: [{ type: 'text', text }],
      }] }],
    });
    return node.id;
  }

  it('摘录最上面一段并计入未确认的修订；改名后仍是它，移到别的项目或删除后等于没指定', async () => {
    const { store } = ports().progress;
    const documentId = createDocument('进展.md', '第一版还在写。');
    designateProgressDocument(store, { projectId, documentId, at: 10 });
    expect((await read()).project.progress).toMatchObject({
      document_node_id: documentId, title: '进展.md', excerpt_markdown: '第一版还在写。', pending_revision_count: 0,
    });

    await writeMarkdownDocumentFromText({
      documentStore: new MarkdownDocumentService(service.getDb()), documentId, targetText: '初稿已写完，等你看。', toolName: 'write_file',
      annotationAdmission: { author: 'ai', meta: { source: 'agent' } }, touchDocumentUpdatedAt: () => {},
    });
    expect((await read()).project.progress).toMatchObject({ excerpt_markdown: '初稿已写完，等你看。', pending_revision_count: 1 });

    workspace.renameNode(documentId, '项目现状.md');
    expect((await read()).project.progress?.title).toBe('项目现状.md');

    transferWorkspaceNode({ db: service.getDb(), nodeId: documentId, targetProjectId: otherId });
    expect((await read()).project.progress).toBeNull();
    // 指定的是“这个项目的进展文档”，搬走后不会自动成为目标项目的。
    expect((await read({}, otherId)).project.progress).toBeNull();

    const next = createDocument('新进展.md', '换了一份。');
    designateProgressDocument(store, { projectId, documentId: next, at: 11 });
    workspace.deleteNode(next);
    expect((await read()).project.progress).toBeNull();
    expect(() => designateProgressDocument(store, { projectId, documentId: next, at: 12 })).toThrow(ProgressDocumentUnavailableError);
    expect(() => designateProgressDocument(store, { projectId, documentId, at: 12 })).toThrow(ProgressDocumentUnavailableError);
  });

  it('一份进展文档读不出来时仍显示是哪份，说明没读到，不当成没指定', async () => {
    const { store, ...rest } = ports().progress;
    designateProgressDocument(store, { projectId, documentId: createDocument('进展.md', '正文。'), at: 10 });
    const { summary, project } = await read({ progress: { store, ...rest, readText: () => { throw new Error('内容损坏'); } } });
    expect(project.progress).toMatchObject({ title: '进展.md', excerpt_markdown: null });
    expect(summary.unavailable).toEqual(['progress']);
  });

  it('只有待确认修订数读不出来时保留进展文档标题、正文和节点，恢复后没有修订是 0', async () => {
    const { store, ...rest } = ports().progress;
    const documentId = createDocument('进展.md', '正文。');
    designateProgressDocument(store, { projectId, documentId, at: 10 });
    const baseline = (await read()).project.progress;
    if (!baseline) throw new Error('场景缺少进展文档');
    expect(baseline.pending_revision_count).toBe(0);

    const degraded = await read({
      progress: {
        store,
        ...rest,
        countPendingRevisions: () => { throw new Error('计数端口损坏'); },
      },
    });
    expect(degraded.project.progress).toMatchObject({
      document_node_id: baseline.document_node_id,
      title: baseline.title,
      excerpt_markdown: baseline.excerpt_markdown,
      pending_revision_count: null,
    });
    expect(degraded.summary.unavailable).toEqual(['progress']);

    const restored = await read();
    expect(restored.project.progress).toMatchObject({
      document_node_id: baseline.document_node_id,
      title: baseline.title,
      excerpt_markdown: baseline.excerpt_markdown,
      pending_revision_count: 0,
    });
  });

  it('最近产出按文档合并，用户自己写的、已删除的和搬走的不算', async () => {
    const ledger = createSqliteActionLedger(service.getDb());
    const actor = { kind: 'run', runId: 'r', rootRunId: 'r', parentRunId: null, conversationId: 'talk', toolCallId: null } as const;
    const write = (who: Parameters<typeof ledger.recorderFor>[0], documentId: string, action: 'create' | 'update') =>
      ledger.recorderFor(who, 'coarse').record({ projectId, documentId, documentType: 'document', action });
    const [draft, own, gone, moved] = ['草稿.md', '随笔.md', '废弃.md', '搬走.md'].map(name => createDocument(name, '正文'));
    if (!draft || !own || !gone || !moved) throw new Error('fixture');
    for (const id of [draft, gone, moved]) write(actor, id, 'create');
    write(actor, draft, 'update');
    write({ kind: 'user' }, own, 'create');
    workspace.deleteNode(gone);
    transferWorkspaceNode({ db: service.getDb(), nodeId: moved, targetProjectId: otherId });
    const { summary, project } = await read();
    expect(project.recent_output_count).toBe(1);
    expect(project.outputs).toMatchObject([{ document_node_id: draft, title: '草稿.md', action: 'created', conversation_id: 'talk' }]);
    expect(summary.projects.find(item => item.project_id === otherId)?.outputs).toEqual([]);
    await addConversation('next', '接手修改', otherId);
    ledger.recorderFor({ ...actor, runId: 'r2', rootRunId: 'r2', conversationId: 'next' }, 'coarse')
      .record({ projectId: otherId, documentId: moved, documentType: 'document', action: 'update' });
    expect((await read()).summary.projects.find(item => item.project_id === otherId)?.recent_output_count).toBe(1);
    expect((await read()).summary.projects.find(item => item.project_id === otherId)?.outputs)
      .toMatchObject([{ document_node_id: moved, action: 'updated', conversation_id: 'next' }]);
  });
});

it('变化合并后通知一次；工具换步单独限频，不当成待办变化', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const published: boolean[] = [];
  const disconnect = connectWorkbenchSources(service.getDb(), {
    subscribeApprovals: listener => approvals.subscribe(listener),
    additional: [], publish: stepOnly => published.push(stepOnly), onPublishFailure: error => { throw error; },
  });
  try {
    await startRun('root');
    await vi.advanceTimersByTimeAsync(500);
    expect(published).toEqual([false]);
    for (const id of ['c1', 'c2', 'c3']) await commitStep('root', [{ id, name: 'grep', args: { pattern: id } }]);
    await vi.advanceTimersByTimeAsync(999);
    expect(published).toEqual([false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(published).toEqual([false, true]);
    requestApproval('root', 'c3', '3');
    ports().progress.store.clear(projectId);
    await vi.advanceTimersByTimeAsync(500);
    expect(published).toEqual([false, true, false]);
    changeProjectStatus(ports().statuses, {
      projectId, status: { health: 'at_risk', headline: '交付缺少附件' }, author: { kind: 'user' }, at: Date.now(),
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(published).toEqual([false, true, false, false]);
  } finally {
    disconnect();
    vi.useRealTimers();
  }
});

it('用户与 Agent 的状态逐次留存，清除保留署名，删除对话不丢历史，删除项目级联清理', async ({ onTestFinished }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  onTestFinished(() => clock.mockRestore());
  const db = service.getDb();
  const history = () => db.prepare(`SELECT health, headline, updated_at, updated_by, conversation_id
    FROM project_status_changes WHERE project_id=? ORDER BY id`).all(projectId);
  const api = ports();
  const http = await startWorkbenchHttp(api);
  onTestFinished(http.close);
  const path = `/projects/${projectId}/status`;
  async function progress(args: string[]) {
    const cli = prepareProgressCli(service.getDb(), args);
    if (cli.status !== 'ready') throw new Error(cli.result.stderr);
    expect(cli.plan.access.internalDataAccess).toBe(args[0] === 'show' ? 'required' : 'write');
    const result = await cli.plan.execute({
      projectId, hostContext: {}, conversationId: 'talk', agentRunId: 'root', signal: new AbortController().signal,
    });
    expect(result.exitCode).toBe(0);
    const output: unknown = JSON.parse(result.stdout);
    return output;
  }
  await progress(['status', 'clear']);
  expect(history()).toEqual([]);
  const risk = { health: 'at_risk', headline: '前两章缺少数据', updated_by: 'agent', conversation_id: 'talk', updated_at: 1000 };
  await progress(['status', 'at_risk', ' 前两章缺少数据 ']);
  const { project } = await read();
  expect(project.progress).toBeNull();
  expect(project.status).toEqual(risk);
  clock.mockReturnValue(1100);
  const edit = { health: 'on_track', headline: '数据已补齐' };
  const revised = { ...edit, updated_at: 1100, updated_by: 'user', conversation_id: null };
  expect((await http.request(path, 'PUT', edit)).status).toBe(204);
  expect(await progress(['show'])).toMatchObject({ status: revised });
  expect((await http.request(path, 'PUT', { ...edit, headline: '多\n行' })).status).toBe(400);
  clock.mockReturnValue(1200);
  expect((await http.request(path, 'PUT', edit)).status).toBe(204);
  const repeated = { ...revised, updated_at: 1200 };
  expect((await read()).project.status).toEqual(repeated);
  changeProjectStatus(api.statuses, { projectId: otherId, at: 1200, author: { kind: 'user' },
    status: { health: 'off_track', headline: '待补附件' } });
  expect(api.statuses.list().size).toBe(2);
  // 同一毫秒清除，按追加顺序仍能识别最新事实。
  await progress(['status', 'clear']);
  expect((await read()).project.status).toBeNull();
  expect(api.statuses.list().get(otherId)?.health).toBe('off_track');
  expect((await http.request(path, 'DELETE')).status).toBe(204);
  const cleared = { ...risk, health: null, headline: null, updated_at: 1200 };
  expect(history()).toEqual([risk, revised, repeated, cleared]);
  expect(await new SQLiteEventStore(db).deleteConversation('talk')).toBe(true);
  expect(history()).toEqual([risk, revised, repeated, cleared]);
  await http.request(path, 'PUT', edit);
  expect((await http.request(path, 'DELETE')).status).toBe(204);
  expect(history().slice(-1)).toEqual([{ ...repeated, health: null, headline: null }]);
  createProjectLifecycle(db).delete(projectId);
  expect(api.statuses.list().has(projectId)).toBe(false);
  expect(history()).toEqual([]);
  expect((await http.request(path, 'PUT', edit)).status).toBe(404);
});

it('本机昨天零点同时用于任务和产出，跨夏令时切换按日历算，产出总数不受回看和展示条数限制', async () => {
  const ledger = createSqliteActionLedger(service.getDb(), { now: () => recordedAt });
  const actor = { kind: 'run', runId: 'r', rootRunId: 'r', parentRunId: null, conversationId: 'talk', toolCallId: 'bulk' } as const;
  const recorder = ledger.recorderFor(actor, 'fine');
  const since = new Date(2026, 2, 8).getTime();
  let recordedAt = since - 1;
  for (let i = 0; i < 6; i++) {
    const node = workspace.createNode({ type: 'document', projectId, name: `${i}.md`, parentId: null });
    const entry = { projectId, documentId: node.id, documentType: 'document', action: 'update' as const };
    recorder.record(entry);
    recordedAt++;
    // 同一个工具调用的多个部分一起保留，足以把其余文档挤出展示查询的回看范围。
    if (i === 5) for (let part = 0; part < 201; part++) recorder.record({ ...entry, part: String(part) });
  }
  for (const [day, yesterday, today] of [
    [new Date(2026, 2, 9, 0, 30), since, '2026-03-09'],
    [new Date(2026, 10, 2, 23, 30), new Date(2026, 10, 1).getTime(), '2026-11-02'],
  ] as const) {
    const { summary, project } = await read({
      now: () => day.getTime(),
      workItems: () => [{ readHandled: () => [], review: noReview, read: async (_ids, period) => {
        expect(period).toEqual({ today, completedSince: yesterday });
        return [];
      } }],
    });
    expect(summary.unavailable).toEqual([]);
    expect(summary.since).toBe(yesterday);
    expect(project.outputs).toHaveLength(1);
    expect(project.recent_output_count).toBe(yesterday === since ? 5 : 0);
  }
});

it('两个插件的任务相加，其中一个读取失败时保留另一个的计数与待办', async () => {
  const source = (id: string): ProjectWorkItems => ({
    projectId, state: 'ready', sourceCount: 1, counts: COUNTS, overdueCount: 1, dueSoonCount: 2, completedCount: 3,
    needs: [{ cause: 'review', title: id, recordId: id, documentId: id, note: null, revision: 1, since: 1, deliverables: [] }],
  });
  const first = { read: () => [source('a')], readHandled: () => [], review: noReview };
  workItems = () => [first, { read: async () => [source('b')], readHandled: () => [], review: noReview }];
  const both = await read();
  expect(both.project.tasks).toMatchObject({ table_count: 2, overdue_count: 2, due_soon_count: 4, completed_count: 6 });
  expect(both.summary.attention_count).toBe(2);
  workItems = () => [first, { read() { throw new Error('broken'); }, readHandled: () => [], review: noReview }];
  const partial = await read();
  expect(partial.summary.unavailable).toEqual(['tasks']);
  expect(partial.project.tasks).toMatchObject({ table_count: 1, completed_count: 3 });
  expect(partial.project.needs.map(need => need.id)).toEqual(['a']);
});

it('来件只改变总览数量，阅读不清除待办，来源异常不伪装为零', async () => {
  const inbox = createSqliteInbox(service.getDb());
  const { id } = inbox.insert(projectId, {
    source: 'mail', account: 'research', external_id: 'q', direction: 'incoming', title: '报价', notify: false,
  }, null);
  const request = { project_id: projectId, item_id: id };
  inbox.update({ ...request, action: 'read' });
  const { summary } = await read();
  expect(summary.attention_count).toBe(1);
  expect(summary.projects.flatMap(entry => entry.needs)).toEqual([]);
  expect((await read({ pendingInboxCount: () => { throw new Error('offline'); } })).summary.unavailable).toContain('inbox');
  inbox.update({ ...request, action: 'handle' });
  expect((await read()).summary.attention_count).toBe(0);
});
