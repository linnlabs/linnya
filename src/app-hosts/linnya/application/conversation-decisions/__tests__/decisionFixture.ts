import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { RunIdSchema, createUserInputEvent, routeRuntimeEvent } from '@linnlabs/linnkit/contracts';
import { COMMAND_RUNTIME_PROTOCOL_VERSION } from '@app/schemas/commands';
import type { ConversationDelegation } from '@app/schemas/conversation-delegations';
import { DatabaseService } from 'src/electron-main/services/database';
import { createProjectLifecycle } from 'src/domains/projects';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createLocalConversationDirectoryPort } from 'src/infra/adapters/conversation-files/local-directory';
import { AGENT_DEFINITION } from '../../../agent-registry/agents/default';
import researchAgent from '../../../agent-registry/agents/research_v1';
import { runnableDefinitionToAgentSpec } from '../../../adapters/runtime/agentDefinitionToAgentSpec';
import { createDecisionMaterialReader } from '../../../adapters/conversation-decisions/createDecisionMaterials';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { createSqliteConversationDecisions, subscribeConversationDecisions } from '../../../adapters/persistence/conversation-decisions';
import { SqliteConversationDirectoryCleanupJobPort } from '../../../adapters/persistence/conversation-files';
import { SQLiteEventStore } from '../../../adapters/persistence/event-store';
import { SqliteRunDescriptorStore } from '../../../adapters/persistence/run-descriptors';
import { createRunExternalSenderReader } from '../../../adapters/persistence/run-registry';
import type { ConversationDeliveryPort } from '../../conversation-delivery/definitions/conversationDelivery';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';
import { createConversationLifecycleApplicationScope } from '../../conversation-lifecycle';
import { createCoreCli } from '../../core-cli';
import { createLinnyaCommandRuntime } from '../../linnya-command';
import { invokePluginCliContribution, PluginCliBridgeFailure } from '../../plugin-cli-shell-bridge';
import { RunDescriptorSchema } from '../../run-resumption';
import { createConversationDecisions } from '..';

/** 送达能力的最小实现：登记写在同一个真实库里，才验得出答复与登记是否一起提交、一起回滚。 */
function createTestDeliveries(db: ReturnType<DatabaseService['getDb']>) {
  db.exec('CREATE TABLE IF NOT EXISTS test_deliveries (id TEXT PRIMARY KEY, conversation_id TEXT, content TEXT, timing TEXT, run_id TEXT)');
  const control = { failNext: false };
  const poked: string[] = [];
  const port: ConversationDeliveryPort = {
    enqueueInTransaction(input) {
      if (!db.inTransaction) throw new Error('delivery must be registered inside the answer transaction');
      db.prepare('INSERT INTO test_deliveries VALUES (?, ?, ?, ?, NULL)').run(input.id, input.conversationId, input.content, input.timing);
      if (control.failNext) throw new Error('delivery registration failed');
    },
    poke: conversationId => { poked.push(conversationId); },
    read: ids => new Map(ids.flatMap(id => {
      const row = db.prepare<[string], { run_id: string | null }>('SELECT run_id FROM test_deliveries WHERE id = ?').get(id);
      return row ? [[id, row.run_id ? { state: 'delivered', runId: row.run_id } : { state: 'pending' }]] : [];
    })),
    cancelInTransaction: () => undefined,
  };
  return {
    port, control, poked,
    list: () => db.prepare<[], { id: string; conversation_id: string; content: string; timing: string }>('SELECT * FROM test_deliveries').all(),
    deliver: (runId: string) => { db.prepare('UPDATE test_deliveries SET run_id = ?').run(runId); },
  };
}

export async function createDecisionFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-decisions-'));
  const databasePath = path.join(root, 'workspace.sqlite');
  const delegations: ConversationDelegation[] = [];
  const reachable = { lead: true };

  function open() {
    const service = new DatabaseService(databasePath);
    service.initialize();
    const db = service.getDb();
    const eventStore = new SQLiteEventStore(db);
    const descriptors = new SqliteRunDescriptorStore(db);
    const directories = createLocalConversationDirectoryPort({ storageRoot: root });
    const { workDirectoryAdmission } = createConversationLifecycleApplicationScope({
      cleanupJobs: new SqliteConversationDirectoryCleanupJobPort(db),
      directories,
      facts: { exists: async () => true, ensure: async () => undefined },
    });
    const fileReader = createNodePhysicalFileReader();
    const deliveries = createTestDeliveries(db);
    const delegationReader: ConversationDelegationReader = {
      findByConversation: id => delegations.find(item => item.conversation_id === id) ?? null,
      listByLead: id => delegations.filter(item => item.lead_conversation_id === id),
      isLeadReachable: delegation => reachable.lead
        && db.prepare('SELECT 1 FROM conversations WHERE conversation_id = ?').get(delegation.lead_conversation_id) !== undefined,
    };
    const changes = { count: 0 };
    const onChanged = () => { changes.count += 1; };
    subscribeConversationDecisions(db, onChanged);
    const materials = createDecisionMaterialReader({ db, admission: workDirectoryAdmission, fileReader });
    const decisions = createConversationDecisions({
      store: createSqliteConversationDecisions(db),
      materials,
      delegations: delegationReader, deliveries: deliveries.port, onChanged,
    });
    const createFor = (environment: 'terminal' | 'agent_shell') => createCoreCli(db, 30_000, fileReader, createVisionForegroundMask(), {
      runs: { readCandidates: async () => new Map() }, approvals: { readControlPending: () => [] },
    }, { environment, readDecisions: () => decisions });

    const dependencies = {
      coreCli: createFor('agent_shell'), resolveCli: () => undefined, internalDataContext: {},
      readConversationProjectId: async (id: string) => (await eventStore.getConversationMetadata(id))?.project_id,
    };
    // 与正式装配一样共用同一套目录准入，才验得出核对本对话文件时会不会等自己。
    const externalTool = createLinnyaCommandRuntime({
      dependencies: { ...dependencies, coreCli: createFor('terminal') }, conversationAdmission: workDirectoryAdmission, readExternalSender: createRunExternalSenderReader(db),
      diagnostics: { recordUnexpectedFailure: ({ error }) => { throw error; } },
    });

    return {
      db, eventStore, decisions, materials, deliveries, changes, delegationReader, fileReader, workDirectoryAdmission, close: () => service.close(),
      async cli(conversationId: string, runId: string, argv: readonly string[], level: 'read_only' | 'standard' = 'standard',
        internalDataAccess: 'allowed' | 'denied' = 'allowed') {
        const { absolutePath } = await directories.ensureDirectory(deriveConversationWorkDirectoryIdentity(conversationId));
        try {
          return await invokePluginCliContribution({
            target: { kind: 'core' }, argv: ['decisions', ...argv],
            scope: {
              conversationId, agentRunId: runId, conversationRoot: absolutePath, invocationIdPrefix: 'test',
              permission: { internalDataAccess, effectiveLevel: level }, permissionSubject: 'this run',
              hostInference: { status: 'unavailable', reason: 'test' }, signals: [],
            },
            dependencies: { ...dependencies, createInvocationId: () => 'invocation' },
          });
        } catch (error) {
          if (error instanceof PluginCliBridgeFailure) return { exitCode: error.exitCode, stdout: '', stderr: error.message };
          throw error;
        }
      },
      /** 外部 Agent 的一次 linnya_command 调用：先登记一次带发件人的工具运行，再走外部入口。 */
      async externalCli(conversationId: string, name: string, argv: readonly string[], sender = 'Claude Code') {
        if (!db.prepare('SELECT 1 FROM runs WHERE id = ?').get(name)) await this.startRun(conversationId, name);
        db.prepare("UPDATE runs SET metadata_json = json_set(metadata_json, '$.externalSender', json(?)) WHERE id = ?")
          .run(JSON.stringify({ entry: 'linnya_cli', name: sender }), name);
        const permission = (await descriptors.load(name))?.commandPermission;
        if (permission?.status !== 'available') throw new Error('missing run permission');
        return externalTool.invoke({
          argv: ['decisions', ...argv], conversationId, agentRunId: name, inputFiles: [], toolCallId: `call-${name}`,
          permission: permission.snapshot,
        });
      },
      /** 一轮真实运行：运行登记、用户消息和 Host 接纳时写下的运行说明。 */
      async startRun(conversationId: string, name: string, role: 'default' | 'specialist' = 'default', runProject = projectId) {
        const agent = role === 'default' ? AGENT_DEFINITION : researchAgent;
        const runId = RunIdSchema.parse(name);
        const message = createUserInputEvent(`input-${name}`, conversationId, `turn-${name}`, name, { timestamp: Date.now() });
        await eventStore.ensureConversation(conversationId, [message], runProject);
        const session = await eventStore.beginRunSession(conversationId, runId, { kind: 'agent' });
        await eventStore.appendEventToRun(session, routeRuntimeEvent(message, { run_id: runId, lane: 'foreground', visibility: 'conversation' }));
        db.prepare("UPDATE runs SET agent_spec_id = ?, status = 'running', metadata_json = ? WHERE id = ?")
          .run(agent.id, JSON.stringify({ lane: 'foreground' }), name);
        await descriptors.insert(RunDescriptorSchema.parse({
          schemaVersion: 1, runId, conversationId, turnId: `turn-${name}`, createdAt: 1,
          agentSpec: runnableDefinitionToAgentSpec(agent),
          request: { query: 'q', promptKey: agent.promptKey, availableTools: ['shell'], frozenSystemPrompt: 'frozen' },
          historyEventIds: [], incomingEventIds: [], runContext: { runId, traceId: 'trace', tags: {} },
          toolContextPatch: {}, executorLocal: {},
          commandPermission: { status: 'available', snapshot: {
            protocol_version: COMMAND_RUNTIME_PROTOCOL_VERSION, kind: 'command_run_permission_snapshot', root_agent_run_id: runId,
            settings_revision: 0, conversation_revision: 0, source: 'global_setting', captured_at_ms: 1, permission_level: 'standard',
            internal_data_access: 'allowed', gui_control: 'denied', local_ipc_control: 'denied', process_lifecycle: 'terminate_with_run',
          } },
          compatibility: { hostVersion: 'test', frameworkVersion: 'test', agentConfiguration: {}, models: {}, plugins: [], skills: {} },
        }));
        return { runId: name, messageId: message.id };
      },
      async writeFile(conversationId: string, name: string, content: string | Uint8Array) {
        const { absolutePath } = await directories.ensureDirectory(deriveConversationWorkDirectoryIdentity(conversationId));
        await mkdir(path.dirname(path.join(absolutePath, name)), { recursive: true });
        await writeFile(path.join(absolutePath, name), content);
      },
    };
  }

  const setup = new DatabaseService(databasePath);
  setup.initialize();
  const projectId = createProjectLifecycle(setup.getDb()).create({ name: '官网改版' });
  setup.close();

  return {
    root, projectId, reachable, open,
    delegate(lead: string, worker: string, title: string) {
      delegations.push({
        id: `delegation-${worker}`, project_id: projectId, title, agent_id: 'default', lead_conversation_id: lead,
        conversation_id: worker, created_at: 1, dispatches: [],
      });
    },
    /** 生成一张可辨认的图片；颜色不同，内容摘要就不同。 */
    image: (color: string) => sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer(),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}
