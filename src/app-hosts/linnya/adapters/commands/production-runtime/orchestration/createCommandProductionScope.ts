import type { ProjectInbox } from '../../../../application/inbox';
import type { WorkbenchBatches } from 'src/app-hosts/linnya/application/workbench';
import type { DelegationCommandPort } from 'src/app-hosts/linnya/application/conversation-delegation';
import { workspaceSchemaWorker } from '../../../semantic-schema-worker/schemaWorker';
import type { ScheduledTasks } from '../../../../application/scheduled-tasks';
import type { ConversationDecisions } from '../../../../application/conversation-decisions';
import type { UserCustomizations } from '../../../../application/user-customizations';
import { createDataEntryReceiver } from '../../../../application/plugin-cli-shell-bridge';
import { createScheduledDeliveryRecorder } from '../../../persistence/scheduled-tasks/recordScheduledDelivery';
import { createProjectScriptFolders } from './createProjectScriptFolders';
import { createScheduledCommandPort } from './createScheduledCommandPort';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import { createCoreCli } from '../../../../application/core-cli';
import { createNodePhysicalFileReader } from '../../../file-read';
import { createConversationFileInputSession } from '../../../plugin-file-input';
import { createHostProjectLocalFolders } from '../../../project-local-folder';
import { pathManager } from 'src/shared/utils/pathManager';
import path from 'node:path';
import { createPluginCliInferenceSession, createPluginInferencePort } from '../../../inference';
import type Database from 'better-sqlite3';
import { SQLiteEventStore } from 'src/app-hosts/linnya/adapters/persistence/event-store';
import { createConversationActivityPorts, createRunExternalSenderReader } from 'src/app-hosts/linnya/adapters/persistence/run-registry';

import { ToolOutputBlobSourceSchema } from 'src/tools/tool_output';
import { createToolOutputTextBlobWriter } from 'src/tools/tool_output/orchestration/createToolOutputTextBlobWriter';
import { createFileCommandOutputArtifactPort } from 'src/infra/adapters/command-runtime/output';
import { createNodeShellWorkingDirectoryFileSystemPort } from 'src/infra/adapters/command-runtime/working-directory';
import type { CommandRunnerProcessPort } from 'src/domains/commands';
import type { CommandExecutionAuditPort } from 'src/domains/audit';
import {
  createSqliteActionLedger,
  readStoredCommandActor,
  type ActionActor,
  type ActionLedgerEntryInput,
} from 'src/domains/action-ledger';
import type {
  ConversationWorkDirectoryAdmissionPort,
} from 'src/app-hosts/linnya/application/conversation-lifecycle';
import {
  SqliteConversationCommandApprovalPort,
} from 'src/app-hosts/linnya/adapters/persistence/command-approvals';
import {
  SqliteCommandCardSettlementPort,
} from 'src/app-hosts/linnya/adapters/persistence/command-card-settlements';
import {
  createDrainableCommandExecutionAuditPort,
} from 'src/app-hosts/linnya/adapters/persistence/command-execution-audit';
import {
  createCommandAgentRunLifecycle,
  createLocalCommandExecutionOwner,
} from '../../process-owner';
import {
  createPrewarmedCommandRunnerProcessPort,
  type CommandRunnerPrewarmMetricsSnapshot,
  type PrewarmedCommandRunnerOptions,
} from '../../runner-runtime';
import {
  createShellCommandRuntimeBackend,
  createShellToolRuntime,
} from '../../shell-runtime';
import type { CommandConstructionPolicy } from '../definitions/commandConstructionPolicy';
import type {
  CommandApprovalHostPort,
  CommandExecutionPresentationHostPort,
} from '../definitions/commandProductionHostPorts';
import type { CommandProductionScope } from '../definitions/commandProductionScope';
import type { CommandRuntimeFacts } from '../definitions/commandRuntimeFacts';
import { validateCommandConstructionPolicy } from '../functions/validateCommandConstructionPolicy';
import { getLogger } from 'src/shared/logger';
import type {
  BackendPluginCliRegistration,
} from 'src/app-hosts/linnya/plugin-registry/registry';
import {
  startPluginCliShellBridgeRuntime,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { createLinnyaCommandRuntime } from 'src/app-hosts/linnya/application/linnya-command';
import { createVisionForegroundMask } from '../../../foreground-mask';

const COMMAND_TEXT_PROJECTION_LIMITS = Object.freeze({
  // stdout + stderr + Shell 控制/续读说明必须留在 Linnkit 默认 20k/1200 行治理阈值内，
  // 否则同一份完整输出会被 Shell 与通用 ToolNode 各落一次 blob。
  maxCharactersPerStream: 8_000,
  maxLinesPerStream: 500,
});
const logger = getLogger('CommandProductionScope');
const DISABLED_RUNNER_PREWARM_METRICS: CommandRunnerPrewarmMetricsSnapshot = Object.freeze({
  warmHits: 0,
  bootingHits: 0,
  misses: 0,
  retiredUnused: 0,
  retiredStartupTimeout: 0,
  retiredIdleTimeout: 0,
  retiredUnclaimedDeath: 0,
  retiredOnDispose: 0,
  warmUpTriggers: 0,
  slotState: 'disposed',
});

/** 日志里的未知异常：命令结果只给关联号，真实原因留在这里。 */
function describeError(error: unknown) {
  return {
    errorName: error instanceof Error ? error.name : typeof error,
    errorMessage: error instanceof Error ? error.message : 'Non-Error failure',
    errorStack: error instanceof Error ? error.stack : undefined,
  };
}

/**
 * App Host 的唯一命令组合根。这里汇合业务 owner、runner、artifact、审批和展示 port；
 * Electron Main 或 App Server 只能在外层选择物理 adapter，不能复制这套 owner。
 */
export async function createCommandProductionScope(input: {
  readonly credentialFilePath: string;
  readonly db: Database.Database;
  readonly inbox?: ProjectInbox;
  readonly readDelegations?: () => DelegationCommandPort | undefined;
  readonly readUserCustomizations: () => UserCustomizations;
  readonly readScheduledTasks?: () => ScheduledTasks | undefined;
  readonly readWorkbenchBatches?: () => WorkbenchBatches | undefined;
  readonly readConversationDecisions?: () => ConversationDecisions | undefined;
  readonly conversationAdmission: ConversationWorkDirectoryAdmissionPort;
  readonly approvalHost: CommandApprovalHostPort;
  readonly commandExecutionAudit: CommandExecutionAuditPort;
  readonly presentationHost: CommandExecutionPresentationHostPort;
  readonly constructionPolicy: CommandConstructionPolicy;
  readonly runtimeFacts: CommandRuntimeFacts;
  readonly runnerProcess: CommandRunnerProcessPort;
  /**
   * 一次性命令 runner 的单槽空白预热配置。默认开启（空闲 120s 退役、启动期限 10s、领取时补位）；
   * 传 `false` 可显式关闭用于冷启动对照。
   */
  readonly runnerPrewarm?: PrewarmedCommandRunnerOptions | false;
  readonly artifactStorageRoot: string;
  resolveToolOutputBlobsDirectory(scope: {
    readonly conversationId: string;
    readonly instanceId: string;
  }): string;
  /** 已启用插件的命令。每次用到时再读：插件可以在运行中启停。 */
  readonly listPluginClis: () => readonly BackendPluginCliRegistration[];
}): Promise<CommandProductionScope> {
  const constructionPolicy = validateCommandConstructionPolicy(input.constructionPolicy);
  const owner = createLocalCommandExecutionOwner({
    maximumActiveExecutions: constructionPolicy.maximumActiveExecutions,
  });
  const cardSettlements = new SqliteCommandCardSettlementPort(input.db);
  const commandExecutionAudit = createDrainableCommandExecutionAuditPort(
    input.commandExecutionAudit,
  );
  const artifactPort = createFileCommandOutputArtifactPort({
    storageRoot: input.artifactStorageRoot,
  });
  const conversationFacts = new SQLiteEventStore(input.db);
  const readConversationProjectId = async (conversationId: string) => (
    (await conversationFacts.getConversationMetadata(conversationId))?.project_id
  );
  const scriptFolders = createProjectScriptFolders(
    createHostProjectLocalFolders(input.db),
    path.join(pathManager.getAppDataPath(), 'scheduled-commands'),
  );
  // 对话里的 Shell 桥与外部终端共用同一组依赖，权限规则只在执行核心里判断一次。
  const pluginCliInvocationDependencies = Object.freeze({
    resolveCli: (pluginId: string) => input.listPluginClis().find(registration => registration.pluginId === pluginId),
    readConversationProjectId,
    internalDataContext: Object.freeze({
      databaseService: Object.freeze({
        getDb: () => input.db,
      }),
    }),
    createConversationInput: ({
      conversationId,
      signal,
      admittedRoot,
    }: {
      readonly conversationId: string;
      readonly signal: AbortSignal;
      readonly admittedRoot?: string;
    }) => (
      createConversationFileInputSession({
        conversationId,
        signal,
        admission: input.conversationAdmission,
        temporaryDirectory: path.join(pathManager.getUploadsPath(), 'temp'),
        ...(admittedRoot !== undefined ? { admittedRoot } : {}),
      })
    ),
    // 插件命令改了用户文档时由插件在自己的提交事务里登记细账；执行者由入口确定，插件不能自报。
    actionLedger: Object.freeze({
      actorForRun: (agentRunId: string, conversationId: string, toolCallId?: string) =>
        readStoredCommandActor(input.db, agentRunId, conversationId, toolCallId),
      record: (actor: ActionActor, entry: ActionLedgerEntryInput) =>
        createSqliteActionLedger(input.db).recorderFor(actor, 'fine').record(entry),
    }),
  });
  // 外部终端和对话 Shell 各用一份。来源在这里定死，命令自己不用猜是谁在调用。
  const createCoreCliFor = (environment: LinnyaCommandEnvironment) => createCoreCli(
    input.db,
    COMMAND_TEXT_PROJECTION_LIMITS.maxCharactersPerStream,
    createNodePhysicalFileReader(),
    createVisionForegroundMask(),
    createConversationActivityPorts(input.db, input.approvalHost),
    {
      environment,
      listPluginCommands: () => input.listPluginClis().map(registration => registration.pluginId),
      inbox: input.inbox,
      readScheduledTasks: input.readScheduledTasks,
      schemaExecution: {
        cli: (...args) => workspaceSchemaWorker(input.db).cli(...args),
        write: (write, signal) => workspaceSchemaWorker(input.db).write(write, signal),
      },
      readBatches: input.readWorkbenchBatches,
      readDecisions: input.readConversationDecisions,
      readDelegations: input.readDelegations,
      readUserCustomizations: input.readUserCustomizations,
    },
  );
  const linnyaCommandRuntime = createLinnyaCommandRuntime({
    dependencies: { ...pluginCliInvocationDependencies, coreCli: createCoreCliFor('terminal') },
    conversationAdmission: input.conversationAdmission,
    readExternalSender: createRunExternalSenderReader(input.db),
    diagnostics: {
      recordUnexpectedFailure({ error, ...failure }) {
        logger.error('外部终端运行的命令发生未知异常', { ...failure, ...describeError(error) });
      },
    },
  });
  const submitDataEntry = createDataEntryReceiver(
    pluginCliInvocationDependencies,
    createScheduledDeliveryRecorder(input.db, () => input.readScheduledTasks?.()?.publish()),
    (error, request, scope) => logger.error('数据录入未取得回执', {
      pluginId: request.pluginId, targetId: request.targetId, batchId: request.batchId,
      projectId: scope.projectId, runId: scope.scheduled?.runId, action: request.action, error,
    }),
  );
  const pluginCliBridge = await startPluginCliShellBridgeRuntime({
    ...pluginCliInvocationDependencies,
    coreCli: createCoreCliFor('agent_shell'),
    createInferenceSession: ({ operations, signal }) => createPluginCliInferenceSession({
      operations, signal, inference: createPluginInferencePort(input.db),
    }),
    diagnostics: {
      recordUnexpectedFailure({
        correlationId,
        stage,
        identity,
        pluginId,
        invocationId,
        error,
      }) {
        logger.error('Plugin CLI bridge 发生未知异常', {
          correlationId,
          stage,
          conversationId: identity.conversation_id,
          agentRunId: identity.agent_run_id,
          originToolCallId: identity.origin_tool_call_id,
          commandExecutionId: identity.command_execution_id,
          ownerGenerationId: identity.owner_generation_id,
          pluginId,
          invocationId,
          ...describeError(error),
        });
      },
    },
  });
  const prewarmedRunner = input.runnerPrewarm === false
    ? undefined
    : createPrewarmedCommandRunnerProcessPort(input.runnerProcess, input.runnerPrewarm);
  const backend = createShellCommandRuntimeBackend({
    owner,
    executionScopes: pluginCliBridge,
    runnerProcess: prewarmedRunner ?? input.runnerProcess,
    artifactPort,
    launchRuntimeContext: {
      shell: input.runtimeFacts.shell,
      environment: input.runtimeFacts.environment,
      defaultHardTimeoutMs: constructionPolicy.defaultHardTimeoutMs,
      maximumHardTimeoutMs: constructionPolicy.maximumHardTimeoutMs,
    },
    initialPtySize: { columns: 80, rows: 24 },
    pipeText: {
      currentLogicalLineLimits: { maxCharactersPerCurrentLine: 20_000 },
      agentTextProjectionLimits: COMMAND_TEXT_PROJECTION_LIMITS,
    },
    ptyText: {
      scrollbackLines: 1_024,
      agentTextProjectionLimits: COMMAND_TEXT_PROJECTION_LIMITS,
      observationLimits: {
        maxSnapshots: 256,
        maxCharactersPerSnapshot: 20_000,
        maxLinesPerSnapshot: 1_024,
      },
    },
    openTextWriter: async ({ launch, source, toolOutputInstanceId }) => createToolOutputTextBlobWriter({
      blobsDirectory: input.resolveToolOutputBlobsDirectory({
        conversationId: launch.proposal.identity.conversation_id,
        instanceId: toolOutputInstanceId,
      }),
      source: ToolOutputBlobSourceSchema.parse({
        kind: 'tool_output_text',
        conversation_id: launch.proposal.identity.conversation_id,
        instance_id: toolOutputInstanceId,
        tool_name: source,
        tool_call_id: launch.proposal.identity.origin_tool_call_id,
      }),
    }),
  });
  const agentRunLifecycle = createCommandAgentRunLifecycle(owner);
  const approvals = new SqliteConversationCommandApprovalPort(input.db);
  const shellToolRuntime = createShellToolRuntime({
    credentialFilePath: input.credentialFilePath,
    backend,
    conversationAdmission: input.conversationAdmission,
    workingDirectoryFileSystem: createNodeShellWorkingDirectoryFileSystemPort(),
    async readLocalFolder(conversationId) {
      const projectId = await readConversationProjectId(conversationId);
      // 没登记本地文件夹的项目，定时脚本放在 Linnya 保留的目录，标准权限的命令也要能写进去。
      return projectId ? (await scriptFolders.read(projectId))?.path : undefined;
    },
    approvals,
    approval: input.approvalHost,
    audit: commandExecutionAudit,
    auditFailures: {
      report: binding => input.presentationHost.reportAuditFailure({ binding }),
      hasFailure: binding => input.presentationHost.hasAuditFailure(binding),
    },
    auditDiagnostics: {
      recordFailure({ binding, stage }) {
        // 审计诊断只保留稳定身份和阶段；命令、输出、环境与异常正文属于其他边界。
        logger.error('命令执行审计写入失败', {
          stage,
          conversationId: binding.identity.conversation_id,
          agentRunId: binding.identity.agent_run_id,
          originToolCallId: binding.identity.origin_tool_call_id,
          commandExecutionId: binding.identity.command_execution_id,
          ownerGenerationId: binding.identity.owner_generation_id,
          processHandle: binding.process_handle,
        });
      },
    },
  });
  let endingPromise: Promise<void> | undefined;

  // 全部可失败依赖完成后才提交 presentation host 绑定；构造中途失败不能污染下一次启动重试。
  try {
    input.presentationHost.bindRuntime({
      control: owner,
      lifecycle: owner,
      settlements: cardSettlements,
      audit: commandExecutionAudit,
    });
  } catch (error: unknown) {
    await prewarmedRunner?.dispose();
    await pluginCliBridge.closeAndWait();
    await owner.endAndWait();
    throw error;
  }

  const inbox = input.inbox;
  return Object.freeze({
    submitDataEntry,
    scheduledCommand: createScheduledCommandPort({
      openDataEntry: ({ projectId, taskId, runId, signal }) =>
        pluginCliBridge.openDataEntry(
          body => submitDataEntry(body, { projectId, scheduled: { taskId, runId }, signal }),
          inbox && (body => {
            signal.throwIfAborted();
            return inbox.receive(projectId, body);
          }),
        ),
      folders: scriptFolders, runtime: input.runtimeFacts,
    }),
    shellToolRuntime,
    linnyaCommandRuntime,
    agentRunLifecycle,
    conversationCleanupCommands: owner,
    conversationApprovalDeletion: approvals,
    conversationCardSettlementDeletion: {
      drainConversation: (conversationId: string) => (
        input.presentationHost.drainConversation(conversationId)
      ),
      deleteForConversation: (conversationId: string) => (
        input.presentationHost.deleteConversationSettlements(conversationId)
      ),
    },
    warmUpRunner() {
      prewarmedRunner?.warmUp();
    },
    readRunnerPrewarmMetrics() {
      return prewarmedRunner ? prewarmedRunner.readMetrics() : DISABLED_RUNNER_PREWARM_METRICS;
    },
    hasExecutingCommands() {
      const snapshot = owner.readActivitySnapshot();
      // reserved 包含尚待用户审批的 proposal，terminal replay 已不持有系统资源；只有以下三态
      // 会让“关闭窗口”真实终止命令，因此不能用总记录数决定是否打扰用户。
      return snapshot.startingCount + snapshot.runningCount + snapshot.stoppingCount > 0;
    },
    endOwnerAndWait() {
      if (endingPromise) return endingPromise;
      input.approvalHost.endOwner();
      // 立即关闭预热补位并与活动命令并行退役空闲载体，避免关机阶段再拉起新进程。
      const prewarmDisposal = prewarmedRunner?.dispose() ?? Promise.resolve();
      endingPromise = owner.endAndWait()
        .then(() => pluginCliBridge.closeAndWait())
        .then(() => input.presentationHost.drainProtectedInputs())
        .then(() => commandExecutionAudit.drain())
        .then(() => input.presentationHost.endAndDrain())
        .finally(() => prewarmDisposal);
      return endingPromise;
    },
  });
}
