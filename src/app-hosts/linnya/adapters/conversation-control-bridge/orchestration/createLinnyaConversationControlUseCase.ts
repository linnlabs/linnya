import type { AuditControlPort } from 'src/domains/audit';
import type { ProjectLifecyclePort } from 'src/domains/projects';
import { skillManagement } from 'src/features/skills';
import { readToolOutputSourceNameByContext } from 'src/tools/tool_output';
import type { CommandApprovalControlPort } from 'src/domains/commands';
import { generateConversationId } from '@linnlabs/linnkit/contracts';
import { JsonValueSchema } from '@app/schemas';
import type { FlowOrchestrator } from 'src/app-hosts/linnya/adapters/flow/flow.orchestrator';
import type { HistoryService } from 'src/features/conversation/history/history.service';
import type { ModelCatalog } from 'src/domains/model-catalog';
import type { ProviderAccountRegistry } from 'src/domains/provider-account';
import type { ToolRuntimePort } from '@linnlabs/linnkit/runtime-kernel';
import type { ConversationWorkDirectoryAdmissionPort } from '../../../application/conversation-lifecycle';
import {
  ConversationControlError,
  createConversationControlUseCase,
  formatCliToolDescription,
  projectConversationControlModels,
  type ConversationControlRunRecord,
  type ConversationControlUseCase,
  type ConversationControlUseCasePorts,
  type ExternalCommandApprovalPort,
} from 'src/app-hosts/linnya/application/conversation-control';
import {
  createExecutionAuditExportUseCase,
  type ExecutionAuditEventPort,
  type ExecutionAuditTelemetryPort,
} from 'src/app-hosts/linnya/application/execution-audit-export';
import {
  evaluateModelRuntimeAvailability,
  type ModelRuntimeAvailabilityContext,
} from 'src/app-hosts/linnya/application/model-runtime-availability';
import { startFlowRun } from './startFlowRun';

interface LinnyaConversationControlUseCaseOwners {
  readonly commandApprovals: CommandApprovalControlPort;
  readonly externalCommandApproval: ExternalCommandApprovalPort;
  readonly projects: Pick<ProjectLifecyclePort, 'list' | 'get' | 'create' | 'update' | 'deleteEmpty'>;
  readonly flow: Pick<
    FlowOrchestrator,
    'pendingExecution' | 'nextDetached' | 'respondInteractionDetached' | 'continueRunDetached' | 'cancelRun'
  >;
  readonly runs: {
    findByConversation(
      conversationId: string,
      options?: { readonly includeChildren?: boolean },
    ): Promise<readonly ConversationControlRunRecord[]>;
  };
  readonly executionProgress: {
    peekMeta(runId: string): Promise<{
      readonly savedAt: number;
      readonly currentNode?: string;
      readonly iterations?: number;
    } | null>;
  };
  readonly modelCatalog: Pick<
    ModelCatalog,
    'getModels' | 'getModel' | 'getInferenceEndpoints' | 'hasCredential'
  >;
  readonly providerAccounts: Pick<ProviderAccountRegistry, 'hasCredential'>;
  /** 本次启动模型配置没有加载成功时的原因；模型入口返回不可用，不列出半加载的目录。 */
  readonly modelsUnavailableReason: string | null;
  readonly telemetry: ExecutionAuditTelemetryPort;
  readonly events: ExecutionAuditEventPort;
  readonly auditControl: AuditControlPort;
  readonly tools: Pick<ToolRuntimePort, 'getToolSchemas' | 'getToolDefinition'>;
  readonly commands: ConversationControlUseCasePorts['commands'];
  /** 会话工作目录准入；只用来把本机路径回给运行命令的终端。 */
  readonly conversationDirectories: ConversationWorkDirectoryAdmissionPort;
  /** 受管图片读取（已复核账本与内容）；会话运行时没有图片存储时缺省。 */
  readonly attachmentImages?: ConversationControlUseCasePorts['attachmentImages'];
  readonly decisions?: ConversationControlUseCasePorts['decisions'];
  readonly history: Pick<
    HistoryService,
    | 'listConversations'
    | 'readUiMessagesTail'
    | 'readUiMessagesBefore'
    | 'readUiMessagesAfter'
    | 'readRunFinalAnswer'
    | 'getConversationMetadata'
    | 'updateConversationSelectedAgent'
    | 'materializeOriginConversation'
  >;
}

/** 把现有 Host owners 接成 CLI use-case ports；这里是适配，不复制任何业务规则。 */
export function createLinnyaConversationControlUseCase(
  owners: LinnyaConversationControlUseCaseOwners,
): ConversationControlUseCase {
  const requireModels = (): void => {
    if (owners.modelsUnavailableReason) {
      throw new ConversationControlError(
        'capability_unavailable',
        `模型相关功能暂不可用：${owners.modelsUnavailableReason}`,
      );
    }
  };
  const modelAvailabilityContext = (): ModelRuntimeAvailabilityContext => ({
    inferenceEndpoints: owners.modelCatalog.getInferenceEndpoints(),
    hasModelCredential: modelId => owners.modelCatalog.hasCredential(modelId),
    hasProviderAccountCredential: accountId => owners.providerAccounts.hasCredential(accountId),
  });
  const audit = createExecutionAuditExportUseCase({
    runs: {
      async listByConversation(conversationId) {
        const runs = await owners.runs.findByConversation(conversationId, {
          includeChildren: true,
        });
        return runs.map(run => ({
          runId: run.runId,
          parentRunId: run.parentRunId,
          agentSpecId: run.agentSpecId,
          status: run.status,
          startedAt: run.startedAt,
          updatedAt: run.updatedAt,
          runIterationsUsed: run.iterationsUsed,
          iterationsUsed: run.iterationsUsed,
          errorCode: run.errorIfAny?.errorCode,
        }));
      },
    },
    telemetry: owners.telemetry,
    events: owners.events,
    now: Date.now,
  });
  return createConversationControlUseCase({
    skills: skillManagement,
    ...(owners.decisions ? { decisions: owners.decisions } : {}),
    ...(owners.attachmentImages ? { attachmentImages: owners.attachmentImages } : {}),
    flow: {
      start: request => startFlowRun(owners.flow, request),
      pendingExecution: runId => owners.flow.pendingExecution(runId),
      respond: request => owners.flow.respondInteractionDetached(request),
      resume: (runId, request) => owners.flow.continueRunDetached(runId, request),
      stop: (runId, conversationId, reason) =>
        owners.flow.cancelRun(runId, conversationId, reason),
    },
    runs: {
      findByConversation: conversationId => owners.runs.findByConversation(conversationId, { includeChildren: true }),
    },
    commandApprovals: owners.commandApprovals,
    externalCommandApproval: owners.externalCommandApproval,
    projects: owners.projects,
    models: {
      list() {
        requireModels();
        const context = modelAvailabilityContext();
        return projectConversationControlModels(owners.modelCatalog.getModels(), context);
      },
      evaluate(modelId, capability) {
        requireModels();
        const model = owners.modelCatalog.getModel(modelId);
        return model
          ? evaluateModelRuntimeAvailability({
              model,
              capability,
              context: modelAvailabilityContext(),
            })
          : undefined;
      },
    },
    executionProgress: {
      async read(runId) {
        const checkpoint = await owners.executionProgress.peekMeta(runId);
        return checkpoint
          ? {
              savedAt: checkpoint.savedAt,
              ...(checkpoint.currentNode ? { currentNode: checkpoint.currentNode } : {}),
              ...(checkpoint.iterations !== undefined
                ? { runIterationsUsed: checkpoint.iterations }
                : {}),
            }
          : null;
      },
      async readLatestExecutionSteps(conversationId, runId) {
        const telemetry = await owners.telemetry.listByConversation(conversationId);
        let latestEmittedAt = -1;
        let latestSteps: number | undefined;
        for (const record of telemetry) {
          if (
            record.kind === 'run_lifecycle'
            && record.runId === runId
            && record.emittedAt >= latestEmittedAt
          ) {
            latestEmittedAt = record.emittedAt;
            latestSteps = record.stepsUsed;
          }
        }
        return latestSteps;
      },
    },
    history: {
      list: query => owners.history.listConversations(query),
      readTail: (conversationId, limit) =>
        owners.history.readUiMessagesTail(conversationId, limit),
      readBefore: (conversationId, cursor, limit) =>
        owners.history.readUiMessagesBefore(conversationId, cursor, limit),
      readAfter: (conversationId, cursor, limit) =>
        owners.history.readUiMessagesAfter(conversationId, cursor, limit),
      readRunFinalAnswer: (conversationId, runId) =>
        owners.history.readRunFinalAnswer(conversationId, runId),
      async readConversationProjectId(conversationId) {
        const metadata = await owners.history.getConversationMetadata(conversationId);
        return metadata ? metadata.project_id : undefined;
      },
      async readSelectedAgent(conversationId) {
        const metadata = await owners.history.getConversationMetadata(conversationId);
        return metadata?.selected_agent_id ?? null;
      },
      updateSelectedAgent: (conversationId, selectedAgentId, projectId) =>
        owners.history.updateConversationSelectedAgent(
          conversationId,
          selectedAgentId,
          projectId ?? null,
        ),
      materializeCliToolSession: ({ conversationId, projectId, title }) =>
        owners.history.materializeOriginConversation({
          conversationId,
          projectId,
          title,
          origin: 'linnya_cli',
        }),
      materializeCliSendConversation: ({ conversationId, projectId, title }) =>
        owners.history.materializeOriginConversation({ conversationId, projectId, title }),
    },
    readToolOutputSourceName: readToolOutputSourceNameByContext,
    commands: owners.commands,
    tools: {
      describe(toolNames) {
        const schemas = owners.tools.getToolSchemas({
          toolNames,
          invocation: {
            query: '',
            promptKey: 'default',
            enableTools: true,
            availableTools: [...toolNames],
          },
        });
        return toolNames.map(name => {
          const schema = schemas.find(candidate => candidate.function.name === name);
          if (!schema) {
            throw new Error(`CLI tool ${name} is not registered`);
          }
          return {
            name,
            description: formatCliToolDescription(name, schema.function.description),
            parameters: JsonValueSchema.parse(schema.function.parameters),
          };
        });
      },
      validateArguments(toolName, args) {
        const validate = owners.tools.getToolDefinition(toolName)?.validateArguments;
        if (!validate) throw new Error(`CLI tool ${toolName} has no argument admission`);
        return validate({ ...args });
      },
    },
    conversationDirectories: {
      resolveLocalPath: conversationId => owners.conversationDirectories.withAdmission(
        { conversationId },
        directory => directory.absolutePath,
      ),
    },
    audit,
    auditControl: owners.auditControl,
    createConversationId: generateConversationId,
    now: Date.now,
  });
}
