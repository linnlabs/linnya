import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RunIdSchema, ToolCallIdSchema, type AgentSpec } from '@linnlabs/linnkit/contracts';
import { execution, graph, runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import type { ConversationExternalSender } from '@app/schemas';
import {
  CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL,
  CONVERSATION_ATTENTION_SETTINGS_SET_CHANNEL,
  CONVERSATION_ATTENTION_VISIBILITY_REPORT_CHANNEL,
  type ConversationAttentionNotification,
} from '@app/schemas/conversation-attention';
import { DecisionCardSchema, type DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationDelegation } from '@app/schemas/conversation-delegations';
import { parseCommandApprovalRequest } from '@app/schemas/commands';
import { DatabaseService } from 'src/electron-main/services/database';
import { createCommandApprovalHost } from '../../../adapters/commands/approval-host';
import {
  createConversationAttentionFactsAdapter,
  createConversationAttentionSettings,
} from '../../../adapters/conversation-attention';
import { createBackendRendererRequestRegistry } from '../../../adapters/backend-renderer-requests/orchestration/createBackendRendererRequestRegistry';
import { registerConversationAttentionRequests } from '../../../adapters/backend-renderer-requests/orchestration/registerConversationAttentionRequests';
import { subscribeRunActivity } from '../../../adapters/persistence/run-activity-signal';
import {
  createConversationActivityPorts,
  createRunExternalSenderReader,
  SQLiteRunRegistryStore,
} from '../../../adapters/persistence/run-registry';
import { listConversationActivities } from '../../conversation-activity';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';
import {
  connectConversationAttention,
  createConversationAttentionVisibilityTracker,
  type ConversationAttentionHandle,
} from '..';

/**
 * 用真实 SQLite、RunRegistry、CommandApprovalHost、文件设置与可见性跟踪跑通完整业务链，
 * 仅替换“把提醒交给桌面”一步；派活与决策卡用符合公开合同的最小内存读写器驱动。
 */
interface MutableDecisionRecord {
  id: string;
  conversation_id: string;
  project_id: string | null;
  run_id: string;
  created_at: number;
  status: DecisionCard['status'];
  title: string;
  forward: DecisionCard['forward'];
}

let tempDir: string;
let settingsPath: string;
let database: DatabaseService;
let supervisor: runSupervisor.DefaultRunSupervisor;
let approvals: ReturnType<typeof createCommandApprovalHost>;
let settings: ReturnType<typeof createConversationAttentionSettings>;
let visibility: ReturnType<typeof createConversationAttentionVisibilityTracker>;
let delegationsByConversation: Map<string, ConversationDelegation>;
let reachableLeads: Set<string>;
let decisionRecords: MutableDecisionRecord[];
let decisionListeners: Set<() => void>;
let notices: ConversationAttentionNotification[];
let errors: string[];
let handle: ConversationAttentionHandle;
let failNotify = false;

const agentSpec: AgentSpec = {
  id: 'attention-agent',
  version: '1.0.0',
  role: 'agent',
  capabilities: ['agent'],
  tools: [],
  contextPolicy: { profileId: 'agent' },
};
const settle = () => new Promise(resolve => setTimeout(resolve, 120));

function createDelegationReader(): ConversationDelegationReader {
  return {
    findByConversation: conversationId => delegationsByConversation.get(conversationId) ?? null,
    listByLead: leadConversationId => (
      [...delegationsByConversation.values()].filter(item => item.lead_conversation_id === leadConversationId)
    ),
    isLeadReachable: delegation => (
      delegation.lead_conversation_id !== null && reachableLeads.has(delegation.lead_conversation_id)
    ),
  };
}

function createDecisionReader(delegations: ConversationDelegationReader) {
  const project = (record: MutableDecisionRecord): DecisionCard => {
    const delegation = delegations.findByConversation(record.conversation_id);
    const responsible: DecisionCard['responsible'] = !delegation
      || record.forward !== null
      || !delegations.isLeadReachable(delegation)
      ? 'user'
      : 'lead';
    return DecisionCardSchema.parse({
      id: record.id,
      conversation_id: record.conversation_id,
      project_id: record.project_id,
      run_id: record.run_id,
      created_at: record.created_at,
      status: record.status,
      responsible,
      proposal: {
        title: record.title,
        change: '调整方案',
        approach: null,
        reason: '需要确认方向',
        options: [
          { id: 'a', label: '方案 A', detail: null },
          { id: 'b', label: '方案 B', detail: null },
        ],
        recommended_option_id: 'a',
        meanwhile: null,
        materials: [],
      },
      material_states: [],
      replaced_by: null,
      forward: record.forward,
      answer: null,
    });
  };
  return {
    async listAwaitingUser() {
      return decisionRecords
        .filter(record => record.status === 'open')
        .map(project)
        .filter(card => card.responsible === 'user');
    },
    subscribe(listener: () => void) {
      decisionListeners.add(listener);
      return () => { decisionListeners.delete(listener); };
    },
  };
}

function notifyDecisionsChanged(): void {
  for (const listener of decisionListeners) listener();
}

async function startAttention(): Promise<ConversationAttentionHandle> {
  const db = database.getDb();
  const delegations = createDelegationReader();
  const decisions = createDecisionReader(delegations);
  const activity = createConversationActivityPorts(db, approvals);
  const facts = createConversationAttentionFactsAdapter(db, approvals);
  const started = connectConversationAttention({
    subscribe: listener => {
      const unsubscribeRuns = subscribeRunActivity(db, listener);
      const unsubscribeApprovals = approvals.subscribe(listener);
      const unsubscribeDecisions = decisions.subscribe(listener);
      return () => {
        unsubscribeRuns();
        unsubscribeApprovals();
        unsubscribeDecisions();
      };
    },
    ports: {
      listActivities: () => listConversationActivities(activity),
      readPendingApprovalIds: facts.readPendingApprovalIds,
      readPendingInteractionId: facts.readPendingInteractionId,
      readExternalSender: createRunExternalSenderReader(db),
      isScheduledRun: facts.isScheduledRun,
      delegations,
      decisions,
      readConversationMeta: facts.readConversationMeta,
      isEnabled: () => settings.read().enabled,
      isConversationVisible: visibility.isConversationVisible,
      notify: async notification => {
        if (failNotify) throw new Error('desktop unavailable');
        notices.push(notification);
      },
      logError: message => { errors.push(message); },
    },
  });
  await started.ready;
  return started;
}

beforeEach(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'linnya-conversation-attention-'));
  settingsPath = path.join(tempDir, 'conversation_attention.json');
  database = new DatabaseService(':memory:');
  database.initialize();
  const db = database.getDb();
  db.prepare("INSERT INTO projects (id, name, created_at, updated_at) VALUES ('project-1', '交稿', 1, 1)").run();
  const insertConversation = db.prepare(
    'INSERT INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, ?, 1, 1)',
  );
  insertConversation.run('user-conv', '用户自己的对话', 'project-1');
  insertConversation.run('cli-conv', 'Linnya CLI · 2026-12-19', 'project-1');
  insertConversation.run('lead-conv', '主控对话', 'project-1');
  insertConversation.run('delegated-conv', '被派调研', 'project-1');
  insertConversation.run('scheduled-conv', '每日巡检', 'project-1');
  insertConversation.run('assistant-conv', '助手对话', null);

  supervisor = new runSupervisor.DefaultRunSupervisor({ registryStore: new SQLiteRunRegistryStore(db) });
  approvals = createCommandApprovalHost();
  approvals.setControlEndpointAvailable(true);
  settings = createConversationAttentionSettings(settingsPath);
  visibility = createConversationAttentionVisibilityTracker();
  delegationsByConversation = new Map();
  reachableLeads = new Set(['lead-conv']);
  decisionRecords = [];
  decisionListeners = new Set();
  notices = [];
  errors = [];
  failNotify = false;
  handle = await startAttention();
});

afterEach(async () => {
  handle.dispose();
  approvals.endOwner();
  await supervisor.drain({ timeoutMs: 100 });
  database.close();
  rmSync(tempDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function registerRun(
  id: string,
  conversationId: string,
  options: {
    readonly externalSender?: ConversationExternalSender;
    readonly scheduled?: boolean;
    readonly delegatedByLead?: string;
    readonly parentRunId?: string;
  } = {},
) {
  const db = database.getDb();
  if (options.delegatedByLead) {
    const existing = delegationsByConversation.get(conversationId);
    const dispatch = {
      request_id: `req-${id}`,
      kind: existing ? 'continue' as const : 'start' as const,
      created_at: 1,
      state: 'started' as const,
      run_id: id,
      failure: null,
    };
    delegationsByConversation.set(conversationId, existing
      ? { ...existing, dispatches: [...existing.dispatches, dispatch] }
      : {
          id: `del-${conversationId}`,
          project_id: 'project-1',
          title: '调研任务',
          agent_id: 'default',
          lead_conversation_id: options.delegatedByLead,
          conversation_id: conversationId,
          created_at: 1,
          dispatches: [dispatch],
        });
  }
  if (options.scheduled) {
    db.prepare(`
      INSERT OR IGNORE INTO scheduled_tasks (
        id, project_id, name, prompt, agent, model_config_id, schedule_kind, cron_expr, one_shot_at,
        schedule_json, missed_policy, permission_level, enabled, paused_reason, consecutive_failures,
        last_viewed_at, unviewed_since_at, checked_through_at, checked_timezone, checked_timezone_offset,
        latest_checked_at, schedule_generation, created_by_kind, created_conversation_id,
        created_run_id, updated_run_id, created_at, updated_at, revision, deleted_at
      ) VALUES (
        'task-1', 'project-1', '每日巡检', 'check', 'default', NULL, 'daily', '0 9 * * *', NULL,
        '{"kind":"daily","time":"09:00"}', 'run_latest', 'standard', 1, NULL, 0,
        NULL, 1, 1, 'Asia/Shanghai', 480,
        1, 1, 'user', NULL, NULL, NULL, 1, 1, 0, NULL
      )
    `).run();
    db.prepare(`
      INSERT INTO scheduled_task_runs (
        id, task_id, planned_at, planned_local, time_zone, trigger, status, reason, skipped_count,
        conversation_id, run_id, permission_level, model_config_id, schedule_generation,
        started_at, ended_at, unread_since_at, viewed_at, approval_notified_at, approval_pending
      ) VALUES (
        ?, 'task-1', ?, ?, 'Asia/Shanghai', 'manual', 'admitted', NULL, 0,
        ?, ?, 'standard', NULL, 1, 1, NULL, NULL, NULL, NULL, 0
      )
    `).run(`srun-${id}`, Date.now() + Math.floor(Math.random() * 10000), `2026-12-19 09:00:${id}`, conversationId, id);
  }

  const runHandle = await supervisor.registerRun({
    runId: RunIdSchema.parse(id),
    parentRunId: options.parentRunId ? RunIdSchema.parse(options.parentRunId) : undefined,
    conversationId,
    agentSpec,
    request: { query: 'fixture' },
    eventBus: new execution.EventBus(`event-${id}`),
    eventStore: new graph.MemoryEventStore(),
    costCollector: { snapshot: () => ({ tokensInput: 0, tokensOutput: 0, latencyMs: 0 }) },
    metadata: {
      lane: options.parentRunId ? 'child' : 'foreground',
      executionId: `execution-${id}`,
      turnId: `turn-${id}`,
      ...(options.externalSender ? { externalSender: options.externalSender } : {}),
    },
  });
  await runHandle.markRunning();
  return runHandle;
}

function approvalRequest(conversationId: string, runId: string, suffix: string) {
  const identity = {
    conversation_id: conversationId,
    agent_run_id: runId,
    origin_tool_call_id: `call-${suffix}`,
    command_execution_id: `command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${suffix}`,
    owner_generation_id: 'command_owner_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2b',
    created_at_ms: 1,
  };
  return parseCommandApprovalRequest({
    protocol_version: 1,
    kind: 'command_approval_request',
    approval_request_id: `command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${suffix}`,
    proposal: {
      protocol_version: 1,
      kind: 'shell_command_proposal',
      identity,
      command: 'rm -rf /secret/sensitive-file.txt',
      cwd: '/tmp',
      permission: {
        protocol_version: 1,
        kind: 'command_permission_snapshot',
        identity,
        base_level: 'standard',
        effective_level: 'standard',
        grant_source: 'global_setting',
        internal_data_access: 'allowed',
      },
    },
    reasons: [{ type: 'fixed_risk_rule', rule_id: 'macos.delete.file', category: 'delete' }],
    available_choices: ['allow_once', 'deny'],
    requested_at_ms: 2,
  });
}

function awaitingInteractionPatch(interactionId: string): runSupervisor.RunAwaitingUserPatch {
  return {
    currentNode: 'wait_user',
    eventId: `evt-${interactionId}`,
    interaction: {
      interactionId,
      toolCallId: ToolCallIdSchema.parse(`tool-${interactionId}`),
      checkpointRevision: 1,
      resumeToken: `token-${interactionId}`,
    },
  };
}

it('四种来源各自等待时如实标注来源，不给非外部来源编发件人，也不携带命令原文；用户后续在被派和定时对话追问归为本人', async () => {
  const userRun = await registerRun('run-user', 'user-conv');
  const externalNamed = await registerRun('run-ext-1', 'cli-conv', {
    externalSender: { entry: 'linnya_cli', name: 'Codex' },
  });
  const delegatedRun = await registerRun('run-del', 'delegated-conv', { delegatedByLead: 'lead-conv' });
  const scheduledRun = await registerRun('run-sched', 'scheduled-conv', { scheduled: true });

  const userApproval = approvalRequest('user-conv', userRun.runId, '1');
  const userReply = approvals.request({ request: userApproval });
  const extApproval = approvalRequest('cli-conv', externalNamed.runId, '2');
  const extReply = approvals.request({ request: extApproval });
  const schedApproval = approvalRequest('scheduled-conv', scheduledRun.runId, '3');
  const schedReply = approvals.request({ request: schedApproval });
  await delegatedRun.markAwaitingUser(awaitingInteractionPatch('ask-del-1'));
  await settle();

  expect(notices).toEqual(expect.arrayContaining([
    {
      kind: 'awaiting_approval',
      counts: { approval: 1, answer: 0, decision: 0 },
      conversation_id: 'user-conv',
      project_id: 'project-1',
      project_name: '交稿',
      conversation_title: '用户自己的对话',
      decision_card_id: null,
      decision_title: null,
      source: { kind: 'user' },
    },
    {
      kind: 'awaiting_approval',
      counts: { approval: 1, answer: 0, decision: 0 },
      conversation_id: 'cli-conv',
      project_id: 'project-1',
      project_name: '交稿',
      conversation_title: 'Linnya CLI · 2026-12-19',
      decision_card_id: null,
      decision_title: null,
      source: { kind: 'external', sender: { entry: 'linnya_cli', name: 'Codex' } },
    },
    {
      kind: 'awaiting_answer',
      counts: { approval: 0, answer: 1, decision: 0 },
      conversation_id: 'delegated-conv',
      project_id: 'project-1',
      project_name: '交稿',
      conversation_title: '被派调研',
      decision_card_id: null,
      decision_title: null,
      source: { kind: 'delegated' },
    },
    {
      kind: 'awaiting_approval',
      counts: { approval: 1, answer: 0, decision: 0 },
      conversation_id: 'scheduled-conv',
      project_id: 'project-1',
      project_name: '交稿',
      conversation_title: '每日巡检',
      decision_card_id: null,
      decision_title: null,
      source: { kind: 'scheduled' },
    },
  ]));
  expect(notices).toHaveLength(4);
  expect(JSON.stringify(notices)).not.toContain('sensitive-file.txt');

  // 结束上述运行后，验证外部未报名称，以及用户在被派与定时对话里自己追问都按真实来源归类。
  approvals.submitControlReply({ conversationId: 'user-conv', runId: userRun.runId, approvalRequestId: userApproval.approval_request_id, choice: 'deny' });
  approvals.submitControlReply({ conversationId: 'cli-conv', runId: externalNamed.runId, approvalRequestId: extApproval.approval_request_id, choice: 'deny' });
  approvals.submitControlReply({ conversationId: 'scheduled-conv', runId: scheduledRun.runId, approvalRequestId: schedApproval.approval_request_id, choice: 'deny' });
  await Promise.all([userReply, extReply, schedReply]);
  await Promise.all([
    userRun.markCompleted(),
    externalNamed.markCompleted(),
    delegatedRun.markCompleted(),
    scheduledRun.markCompleted(),
  ]);
  await settle();
  notices.length = 0;

  const externalUnnamed = await registerRun('run-ext-2', 'cli-conv', { externalSender: { entry: 'linnya_cli' } });
  const followUpDelegated = await registerRun('run-del-followup', 'delegated-conv');
  const followUpScheduled = await registerRun('run-sched-followup', 'scheduled-conv');
  await externalUnnamed.markAwaitingUser(awaitingInteractionPatch('ask-ext-2'));
  await followUpDelegated.markAwaitingUser(awaitingInteractionPatch('ask-del-user'));
  await followUpScheduled.markAwaitingUser(awaitingInteractionPatch('ask-sched-user'));
  await settle();

  expect(notices).toEqual(expect.arrayContaining([
    expect.objectContaining({ conversation_id: 'cli-conv', source: { kind: 'external', sender: { entry: 'linnya_cli' } } }),
    expect.objectContaining({ conversation_id: 'delegated-conv', source: { kind: 'user' } }),
    expect.objectContaining({ conversation_id: 'scheduled-conv', source: { kind: 'user' } }),
  ]));
  expect(notices.find(item => item.conversation_id === 'cli-conv')?.source).toEqual({
    kind: 'external',
    sender: { entry: 'linnya_cli' },
  });
  expect(errors).toEqual([]);
});

it('正在看着那段对话时不发、看着别处时发；窗口失焦或关闭会话后照常发，切走不补发已看过的旧等待', async () => {
  visibility.report('win-1', { windowFocused: true, visibleConversationId: 'user-conv' });

  const viewedRun = await registerRun('run-viewed', 'user-conv');
  const otherRun = await registerRun('run-other', 'cli-conv');
  await viewedRun.markAwaitingUser(awaitingInteractionPatch('ask-viewed-1'));
  await otherRun.markAwaitingUser(awaitingInteractionPatch('ask-other-1'));
  await settle();

  expect(notices).toHaveLength(1);
  expect(notices[0]?.conversation_id).toBe('cli-conv');

  // 用户切去别的页面，之前当场看过而抑制的 ask-viewed-1 不会补发。
  visibility.report('win-1', { windowFocused: true, visibleConversationId: null });
  await otherRun.markCompleted();
  await settle();
  expect(notices).toHaveLength(1);

  // 窗口在 user-conv 但已失焦（最小化或切到别的应用）：新等待照常发系统通知。
  await viewedRun.markCompleted();
  visibility.report('win-1', { windowFocused: false, visibleConversationId: 'user-conv' });
  const unfocusedRun = await registerRun('run-unfocused', 'user-conv');
  await unfocusedRun.markAwaitingUser(awaitingInteractionPatch('ask-unfocused-1'));
  await settle();
  expect(notices).toHaveLength(2);
  expect(notices[1]?.conversation_id).toBe('user-conv');

  // 多窗口：win-2 聚焦看着 user-conv 时抑制；win-2 移除后恢复通知。
  await unfocusedRun.markCompleted();
  visibility.report('win-2', { windowFocused: true, visibleConversationId: 'user-conv' });
  const secondWindowRun = await registerRun('run-win2', 'user-conv');
  await secondWindowRun.markAwaitingUser(awaitingInteractionPatch('ask-win2-1'));
  await settle();
  expect(notices).toHaveLength(2);

  await secondWindowRun.markCompleted();
  visibility.remove('win-2');
  const afterCloseRun = await registerRun('run-after-close', 'user-conv');
  await afterCloseRun.markAwaitingUser(awaitingInteractionPatch('ask-after-close'));
  await settle();
  expect(notices).toHaveLength(3);
  expect(notices[2]?.conversation_id).toBe('user-conv');
});

it('决策卡提卡后继续干不发、停下才发；归主控不发、转交或主控不可用后发；同一次停下多件事合成一条', async () => {
  // 1. 运行中提卡不发；停下后仍未答才发；后续再启停不重发同一张卡。
  const runningCardRun = await registerRun('run-card-1', 'user-conv');
  decisionRecords.push({
    id: 'card-1',
    conversation_id: 'user-conv',
    project_id: 'project-1',
    run_id: runningCardRun.runId,
    created_at: 10,
    status: 'open',
    title: '采用新版导航',
    forward: null,
  });
  notifyDecisionsChanged();
  await settle();
  expect(notices).toEqual([]);

  await runningCardRun.markCompleted();
  await settle();
  expect(notices).toEqual([{
    kind: 'pending_decision',
    counts: { approval: 0, answer: 0, decision: 1 },
    conversation_id: 'user-conv',
    project_id: 'project-1',
    project_name: '交稿',
    conversation_title: '用户自己的对话',
    decision_card_id: 'card-1',
    decision_title: '采用新版导航',
    source: { kind: 'user' },
  }]);

  // 同一对话随后又跑一轮并停下，card-1 仍未答但不重复通知。
  const followRun = await registerRun('run-card-followup', 'user-conv');
  await settle();
  await followRun.markCompleted();
  await settle();
  expect(notices).toHaveLength(1);

  // 2. 运行中提卡并在停下前已被答复：停下时不发。
  const answeredBeforeStop = await registerRun('run-card-answered', 'assistant-conv');
  decisionRecords.push({
    id: 'card-answered',
    conversation_id: 'assistant-conv',
    project_id: null,
    run_id: answeredBeforeStop.runId,
    created_at: 20,
    status: 'open',
    title: '临时选择',
    forward: null,
  });
  notifyDecisionsChanged();
  await settle();
  decisionRecords[decisionRecords.length - 1]!.status = 'answered';
  await answeredBeforeStop.markCompleted();
  await settle();
  expect(notices).toHaveLength(1);

  // 3. 被派对话提的卡先归主控：即使被派对话停下也不通知用户；转交后才发。
  const delegatedRun = await registerRun('run-del-card', 'delegated-conv', { delegatedByLead: 'lead-conv' });
  decisionRecords.push({
    id: 'card-lead-1',
    conversation_id: 'delegated-conv',
    project_id: 'project-1',
    run_id: delegatedRun.runId,
    created_at: 30,
    status: 'open',
    title: '选型对比',
    forward: null,
  });
  await delegatedRun.markCompleted();
  notifyDecisionsChanged();
  await settle();
  expect(notices).toHaveLength(1);

  decisionRecords.find(item => item.id === 'card-lead-1')!.forward = {
    conversation_id: 'lead-conv',
    run_id: 'lead-run-1',
    recommendation: '建议选方案 A',
    forwarded_at: 35,
  };
  notifyDecisionsChanged();
  await settle();
  expect(notices).toHaveLength(2);
  expect(notices[1]).toEqual({
    kind: 'pending_decision',
    counts: { approval: 0, answer: 0, decision: 1 },
    conversation_id: 'delegated-conv',
    project_id: 'project-1',
    project_name: '交稿',
    conversation_title: '被派调研',
    decision_card_id: 'card-lead-1',
    decision_title: '选型对比',
    source: { kind: 'delegated' },
  });

  // 4. 另一张归主控的卡在主控不可用（改归用户）时发通知。
  decisionRecords.push({
    id: 'card-lead-2',
    conversation_id: 'delegated-conv',
    project_id: 'project-1',
    run_id: delegatedRun.runId,
    created_at: 40,
    status: 'open',
    title: '补充验收范围',
    forward: null,
  });
  notifyDecisionsChanged();
  await settle();
  expect(notices).toHaveLength(2);

  reachableLeads.delete('lead-conv');
  notifyDecisionsChanged();
  await settle();
  expect(notices).toHaveLength(3);
  expect(notices[2]).toMatchObject({
    kind: 'pending_decision',
    decision_card_id: 'card-lead-2',
    decision_title: '补充验收范围',
    source: { kind: 'delegated' },
  });

  // 5. 同一次停下同时有审批、提问与待答决策卡，合并为一条通知。
  const mergedRun = await registerRun('run-merged', 'cli-conv', {
    externalSender: { entry: 'linnya_cli', name: 'Codex' },
  });
  decisionRecords.push({
    id: 'card-merged',
    conversation_id: 'cli-conv',
    project_id: 'project-1',
    run_id: mergedRun.runId,
    created_at: 50,
    status: 'open',
    title: '合并发布窗口',
    forward: null,
  });
  const mergedApproval = approvalRequest('cli-conv', mergedRun.runId, '9');
  const mergedApprovalReply = approvals.request({ request: mergedApproval });
  await mergedRun.markAwaitingUser(awaitingInteractionPatch('ask-merged'));
  notifyDecisionsChanged();
  await settle();

  expect(notices).toHaveLength(4);
  expect(notices[3]).toEqual({
    kind: 'awaiting_approval',
    counts: { approval: 1, answer: 1, decision: 1 },
    conversation_id: 'cli-conv',
    project_id: 'project-1',
    project_name: '交稿',
    conversation_title: 'Linnya CLI · 2026-12-19',
    decision_card_id: 'card-merged',
    decision_title: '合并发布窗口',
    source: { kind: 'external', sender: { entry: 'linnya_cli', name: 'Codex' } },
  });

  // 审批处理完后运行仍停在同一个 ask-merged 上，不重复通知已合并过的提问或决策卡。
  approvals.submitControlReply({
    conversationId: 'cli-conv',
    runId: mergedRun.runId,
    approvalRequestId: mergedApproval.approval_request_id,
    choice: 'deny',
  });
  await mergedApprovalReply;
  await settle();
  expect(notices).toHaveLength(4);
});

it('主控转交的卡同时显示在主控对话里，用户正看着主控对话时不再提醒；看着别处照常提醒', async () => {
  const run = await registerRun('run-forwarded', 'delegated-conv', { delegatedByLead: 'lead-conv' });
  await run.markCompleted();
  const forward = { conversation_id: 'lead-conv', run_id: 'lead-run', recommendation: '建议选方案 A', forwarded_at: 20 };
  const card = { conversation_id: 'delegated-conv', project_id: 'project-1', run_id: run.runId, created_at: 10, status: 'open' as const, forward };

  visibility.report('win-1', { windowFocused: true, visibleConversationId: 'lead-conv' });
  decisionRecords.push({ ...card, id: 'card-seen', title: '看得见的卡' });
  notifyDecisionsChanged();
  await settle();
  expect(notices).toEqual([]);

  visibility.report('win-1', { windowFocused: true, visibleConversationId: 'user-conv' });
  decisionRecords.push({ ...card, id: 'card-unseen', title: '看不见的卡' });
  notifyDecisionsChanged();
  await settle();
  expect(notices.map(item => [item.decision_card_id, item.counts.decision])).toEqual([['card-unseen', 1]]);
});

it('同一段等待状态反复变化只发一次；处理完进入新等待会再发；投递失败只记日志不阻塞后续', async () => {
  const run = await registerRun('run-flicker', 'user-conv');
  const first = approvalRequest('user-conv', run.runId, '4');
  const second = approvalRequest('user-conv', run.runId, '5');
  const firstReply = approvals.request({ request: first });
  const secondReply = approvals.request({ request: second });
  await settle();

  expect(notices).toHaveLength(1);
  expect(notices[0]?.counts).toEqual({ approval: 2, answer: 0, decision: 0 });

  // 解掉其中一条，另一条仍在等，不重复通知。
  approvals.submitControlReply({ conversationId: 'user-conv', runId: run.runId, approvalRequestId: first.approval_request_id, choice: 'allow_once' });
  await firstReply;
  await settle();
  expect(notices).toHaveLength(1);

  // 全部解掉后进入全新的第三条审批，会再次通知。
  approvals.submitControlReply({ conversationId: 'user-conv', runId: run.runId, approvalRequestId: second.approval_request_id, choice: 'allow_once' });
  await secondReply;
  await settle();

  failNotify = true;
  const third = approvalRequest('user-conv', run.runId, '6');
  const thirdReply = approvals.request({ request: third });
  await settle();
  expect(notices).toHaveLength(1);
  expect(errors).toEqual(['Conversation attention notification unavailable']);

  // 失败后不重发 third；等下一条全新的审批时恢复正常。
  failNotify = false;
  approvals.submitControlReply({ conversationId: 'user-conv', runId: run.runId, approvalRequestId: third.approval_request_id, choice: 'deny' });
  await thirdReply;
  await settle();
  expect(notices).toHaveLength(1);

  const fourth = approvalRequest('user-conv', run.runId, '7');
  const fourthReply = approvals.request({ request: fourth });
  await settle();
  expect(notices).toHaveLength(2);
  expect(notices[1]?.counts).toEqual({ approval: 1, answer: 0, decision: 0 });

  approvals.submitControlReply({ conversationId: 'user-conv', runId: run.runId, approvalRequestId: fourth.approval_request_id, choice: 'deny' });
  await fourthReply;
});

it('开关关掉后不发通知但侧栏运行状态仍在；设置落盘保留；重新打开后只通知新等待', async () => {
  expect(settings.read()).toEqual({ enabled: true });
  expect(settings.write({ enabled: false })).toEqual({ enabled: false });
  // 另建实例从磁盘重读，证明设置已持久化。
  expect(createConversationAttentionSettings(settingsPath).read()).toEqual({ enabled: false });

  const run = await registerRun('run-muted', 'user-conv');
  const approval = approvalRequest('user-conv', run.runId, '8');
  const reply = approvals.request({ request: approval });
  await settle();

  expect(notices).toEqual([]);
  const activityPorts = createConversationActivityPorts(database.getDb(), approvals);
  const sidebarActivities = await listConversationActivities(activityPorts);
  expect(sidebarActivities.conversations).toContainEqual(expect.objectContaining({
    conversation_id: 'user-conv',
    activity: expect.objectContaining({ state: 'awaiting_approval', pending_approval_count: 1 }),
  }));

  // 重新开启开关：已存在的旧审批不补发，随后新来的提问照常通知。
  settings.write({ enabled: true });
  approvals.submitControlReply({ conversationId: 'user-conv', runId: run.runId, approvalRequestId: approval.approval_request_id, choice: 'deny' });
  await reply;
  await settle();
  expect(notices).toEqual([]);

  await run.markAwaitingUser(awaitingInteractionPatch('ask-after-reenable'));
  await settle();
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({ kind: 'awaiting_answer', conversation_id: 'user-conv' });
});

it('重启恢复后跨重启保留的 awaiting_user 运行与旧待答决策卡不重发；新等待与刚转交的卡照常发', async () => {
  const db = database.getDb();
  const persistedRun = await registerRun('run-survive-restart', 'user-conv');
  await persistedRun.markAwaitingUser(awaitingInteractionPatch('ask-before-restart'));
  const stoppedCardRun = await registerRun('run-old-card', 'cli-conv');
  decisionRecords.push({
    id: 'card-before-restart',
    conversation_id: 'cli-conv',
    project_id: 'project-1',
    run_id: stoppedCardRun.runId,
    created_at: 100,
    status: 'open',
    title: '重启前的旧决策',
    forward: null,
  });
  await stoppedCardRun.markCompleted();

  const delegatedRun = await registerRun('run-del-before-restart', 'delegated-conv', { delegatedByLead: 'lead-conv' });
  decisionRecords.push({
    id: 'card-lead-before-restart',
    conversation_id: 'delegated-conv',
    project_id: 'project-1',
    run_id: delegatedRun.runId,
    created_at: 110,
    status: 'open',
    title: '重启后转交的决策',
    forward: null,
  });
  await delegatedRun.markCompleted();
  notifyDecisionsChanged();
  await settle();

  expect(notices).toHaveLength(2);
  notices.length = 0;

  // 模拟进程重启：断开旧订阅、新建 Supervisor 执行真实 recoverOnBoot + restoreRun。
  handle.dispose();
  await supervisor.drain({ timeoutMs: 100 });
  const restartedRegistry = new SQLiteRunRegistryStore(db);
  supervisor = new runSupervisor.DefaultRunSupervisor({
    registryStore: restartedRegistry,
    canRestoreRun: async record => record.runId === persistedRun.runId,
  });
  await supervisor.recoverOnBoot('application restarted');
  const restored = await restartedRegistry.load(persistedRun.runId);
  expect(restored?.status).toBe('awaiting_user');
  await supervisor.restoreRun({
    runId: persistedRun.runId,
    conversationId: 'user-conv',
    agentSpec,
    request: { query: 'fixture' },
    concurrencyKey: 'conversation:user-conv:foreground',
    eventBus: new execution.EventBus('event-restored'),
    eventStore: new graph.MemoryEventStore(),
    costCollector: { snapshot: () => ({ tokensInput: 0, tokensOutput: 0, latencyMs: 0 }) },
  });

  // 重新挂载通知模块：先采启动基线，跨重启仍在等的 ask-before-restart 与 card-before-restart 不重发。
  handle = await startAttention();
  notifyDecisionsChanged();
  await settle();
  expect(notices).toEqual([]);

  // 重启后主控把旧的归主控卡转交用户：应通知一次。
  decisionRecords.find(item => item.id === 'card-lead-before-restart')!.forward = {
    conversation_id: 'lead-conv',
    run_id: 'lead-run-after',
    recommendation: '请你拍板',
    forwarded_at: 200,
  };
  notifyDecisionsChanged();
  await settle();
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({
    kind: 'pending_decision',
    conversation_id: 'delegated-conv',
    decision_card_id: 'card-lead-before-restart',
  });

  // 重启后新发起的等待照常通知。
  const freshRun = await registerRun('run-after-restart', 'assistant-conv');
  await freshRun.markAwaitingUser(awaitingInteractionPatch('ask-after-restart'));
  await settle();
  expect(notices).toHaveLength(2);
  expect(notices[1]).toMatchObject({
    kind: 'awaiting_answer',
    conversation_id: 'assistant-conv',
    project_id: null,
    project_name: null,
    source: { kind: 'user' },
  });
});

it('Backend Renderer Requests 暴露开关读写和按会话隔离的可见性上报，并在会话断开时自动清除可见性', async () => {
  const registry = createBackendRendererRequestRegistry();
  registerConversationAttentionRequests({ settings, visibility, dispose: () => undefined }, registry);

  expect(await registry.invoke(CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL, [])).toEqual({ enabled: true });
  expect(await registry.invoke(CONVERSATION_ATTENTION_SETTINGS_SET_CHANNEL, [{ enabled: false }])).toEqual({ enabled: false });
  expect(await registry.invoke(CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL, [])).toEqual({ enabled: false });

  const sessionController = new AbortController();
  const requestController = new AbortController();
  await registry.invoke(
    CONVERSATION_ATTENTION_VISIBILITY_REPORT_CHANNEL,
    [{ window_focused: true, visible_conversation_id: 'user-conv' }],
    { rendererSessionId: 'session-1', sessionSignal: sessionController.signal, signal: requestController.signal },
  );
  expect(visibility.isConversationVisible('user-conv')).toBe(true);

  sessionController.abort(new Error('renderer_session_closed'));
  expect(visibility.isConversationVisible('user-conv')).toBe(false);
});
