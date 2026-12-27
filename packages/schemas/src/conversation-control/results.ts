import { ConversationControlDecisionsResponseSchema } from './decisions';
import { ConversationControlSkillsResponseSchema } from './skills';
import { ConversationControlProjectsResponseSchema } from './projects';
import { z } from 'zod';
import {
  NonEmptyStringSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
  TrimmedStringSchema,
} from '../scalar-schemas';
import { ConversationControlAuditLevelResponseSchema, ConversationControlConnectionContextSchema } from './auditControl';
import { ConversationControlAuditLlmResponsesSchema } from './llmResponseAudit';
import { CommandApprovalPendingProjectionV1Schema } from '../commands';
import { ConversationControlCommandApprovalsResponseSchema } from './commandApprovals';
import { JsonValueSchema } from '../json-value';
import { ConversationHistoryListItemSchema } from '../conversation/history';
import { ConversationUiMessageSchema } from '../conversation/ui-message';
import { ConversationAttachmentRefSchema } from '../conversation/attachment-ref';
import { ModelPickerReasoningSchema } from '../model-picker';
import { CONVERSATION_CONTROL_SCHEMA_VERSION } from './protocol';
import { ConversationControlToolNameSchema } from './commands';
import { ConversationControlAuditWorkspaceDocumentsSchema } from './workspaceDocumentAudit';

const SuccessBaseFields = {
  schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
  ok: z.literal(true),
} as const;

const OpaqueIdSchema = TrimmedStringSchema;

// 运行计数、耗时与序号共用相同的数值约束。可选性在字段上显式保留。
const OptionalNonnegativeIntegerSchema = NonNegativeIntegerSchema.optional();

export const ConversationControlAcceptedReceiptSchema = z
  .object({
    conversation_id: OpaqueIdSchema,
    user_message_id: OpaqueIdSchema,
    turn_id: OpaqueIdSchema,
    run_id: OpaqueIdSchema,
    execution_id: OpaqueIdSchema,
    agent_id: OpaqueIdSchema,
    accepted_at: z.number().finite().nonnegative(),
  })
  .strict();

export type ConversationControlAcceptedReceipt = z.infer<
  typeof ConversationControlAcceptedReceiptSchema
>;

export const ConversationControlSendResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('send'),
    receipt: ConversationControlAcceptedReceiptSchema,
  })
  .strict();

const ConversationControlModelUnavailableReasonSchema = z.enum([
  'capability_missing',
  'route_missing',
  'credential_missing',
]);

const ConversationControlModelSummaryBaseFields = {
  model_config_id: OpaqueIdSchema,
  model_name: OpaqueIdSchema,
  display_name: OpaqueIdSchema,
  catalog_source: z.enum(['default', 'account', 'user']),
  input_support: z
    .object({
      user_image: z.boolean(),
      tool_result_image: z.boolean(),
    })
    .strict()
    .optional(),
  reasoning: ModelPickerReasoningSchema.optional(),
} as const;

export const ConversationControlModelSummarySchema = z.discriminatedUnion('available', [
  z.object({ ...ConversationControlModelSummaryBaseFields, available: z.literal(true) }).strict(),
  z
    .object({
      ...ConversationControlModelSummaryBaseFields,
      available: z.literal(false),
      unavailable_reason: ConversationControlModelUnavailableReasonSchema,
    })
    .strict(),
]);

export const ConversationControlModelsResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('models'),
    chat: z.array(ConversationControlModelSummarySchema),
    image_generation: z.array(ConversationControlModelSummarySchema),
  })
  .strict();

export const ConversationControlListResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('list'),
    conversations: z.array(ConversationHistoryListItemSchema),
    next_cursor: OpaqueIdSchema.optional(),
    has_more: z.boolean(),
  })
  .strict();

const MessagesWindowFields = {
  ...SuccessBaseFields,
  command: z.literal('messages'),
  conversation_id: OpaqueIdSchema,
} as const;

export const ConversationControlMessagesResponseSchema = z.discriminatedUnion('status', [
  z
    .object({
      ...MessagesWindowFields,
      status: z.literal('ready'),
      messages: z.array(ConversationUiMessageSchema),
      has_more_before: z.boolean(),
      has_more_after: z.boolean(),
      prev_cursor: PositiveIntegerSchema.optional(),
      next_cursor: PositiveIntegerSchema.optional(),
      revision: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      ...MessagesWindowFields,
      status: z.literal('preparing'),
    })
    .strict(),
]);

export const ConversationControlRunStatusSchema = z.enum([
  'pending',
  'running',
  'paused',
  'awaiting_user',
  'completed',
  'failed',
  'cancelled',
]);

export const ConversationControlPendingInteractionSchema = z
  .object({
    interaction_id: OpaqueIdSchema,
    tool_name: OpaqueIdSchema,
    prompt: z.string().optional(),
    form: JsonValueSchema.optional(),
  })
  .strict();

export const ConversationControlRunStatusSnapshotSchema = z
  .object({
    conversation_id: OpaqueIdSchema,
    run_id: OpaqueIdSchema,
    turn_id: OpaqueIdSchema,
    execution_id: OpaqueIdSchema,
    agent_id: OpaqueIdSchema,
    status: ConversationControlRunStatusSchema,
    current_node: TrimmedStringSchema.optional(),
    execution_steps_used: OptionalNonnegativeIntegerSchema,
    run_iterations_used: OptionalNonnegativeIntegerSchema,
    iterations_used: OptionalNonnegativeIntegerSchema,
    started_at: z.number().finite().nonnegative(),
    updated_at: z.number().finite().nonnegative(),
    pause: z.object({ settled: z.boolean(), reason: z.string().optional() }).strict().optional(),
    terminal_at: z.number().finite().nonnegative().optional(),
    pending_interaction: ConversationControlPendingInteractionSchema.optional(),
    command_approvals: z.array(CommandApprovalPendingProjectionV1Schema),
    result_available: z.boolean(),
    error: z
      .object({
        code: OpaqueIdSchema,
        message: z.string(),
        recoverable: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type ConversationControlRunStatusSnapshot = z.infer<
  typeof ConversationControlRunStatusSnapshotSchema
>;

export const ConversationControlStatusResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('status'),
    conversation_id: OpaqueIdSchema,
    run: ConversationControlRunStatusSnapshotSchema.nullable(),
  })
  .strict();

export const ConversationControlProgressFrameSchema = z
  .object({
    schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
    frame: z.literal('status'),
    sequence: NonNegativeIntegerSchema,
    observed_at: z.number().finite().nonnegative(),
    snapshot: ConversationControlRunStatusSnapshotSchema.nullable(),
  })
  .strict();

export const ConversationControlRespondResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('respond'),
    receipt: ConversationControlAcceptedReceiptSchema.omit({ user_message_id: true })
      .extend({
        interaction_id: OpaqueIdSchema,
      })
      .strict(),
  })
  .strict();

export const ConversationControlResumeResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('resume'),
    // continuation 不提交 user_input，也不消费 interaction，因此回执只描述 execution ownership。
    receipt: ConversationControlAcceptedReceiptSchema.omit({ user_message_id: true }).strict(),
  })
  .strict();

export const ConversationControlStopResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('stop'),
    conversation_id: OpaqueIdSchema,
    run_id: OpaqueIdSchema,
    requested_reason: TrimmedStringSchema,
    outcome: z.enum(['cancelled', 'completed', 'failed']),
    completed_at: z.number().finite().nonnegative(),
  })
  .strict();

const ResultResponseFields = {
  ...SuccessBaseFields,
  command: z.literal('result'),
  conversation_id: OpaqueIdSchema,
  run_id: OpaqueIdSchema,
  outcome: z.enum(['completed', 'failed', 'cancelled']),
  completed_at: z.number().finite().nonnegative(),
} as const;

export const ConversationControlResultResponseSchema = z.discriminatedUnion('result_status', [
  z
    .object({
      ...ResultResponseFields,
      result_status: z.literal('available'),
      message: ConversationUiMessageSchema.refine(
        message => message.message_type === 'final_answer',
        'result message must be a final_answer'
      ),
    })
    .strict(),
  z
    .object({
      ...ResultResponseFields,
      result_status: z.literal('unavailable'),
      reason: z.enum(['run_not_completed', 'final_answer_missing', 'projection_preparing']),
    })
    .strict(),
]);

export const ConversationControlToolSummarySchema = z
  .object({
    name: ConversationControlToolNameSchema,
    description: TrimmedStringSchema,
  })
  .strict();

export const ConversationControlToolDescriptorSchema =
  ConversationControlToolSummarySchema.extend({ parameters: JsonValueSchema }).strict();

const ToolsResponseBaseFields = {
  ...SuccessBaseFields,
  command: z.literal('tools'),
} as const;

export const ConversationControlToolsResponseSchema = z.discriminatedUnion('action', [
  z.object({
    ...ToolsResponseBaseFields,
    action: z.literal('web_access'),
    enabled: z.boolean(),
  }).strict(),
  z
    .object({
      ...ToolsResponseBaseFields,
      action: z.literal('list'),
      tools: z.array(ConversationControlToolSummarySchema),
    })
    .strict(),
  z
    .object({
      ...ToolsResponseBaseFields,
      action: z.literal('describe'),
      tool: ConversationControlToolDescriptorSchema,
    })
    .strict(),
  z
    .object({
      ...ToolsResponseBaseFields,
      action: z.literal('call'),
      tool_name: ConversationControlToolNameSchema,
      receipt: ConversationControlAcceptedReceiptSchema,
      /** 只给项目时，本次是否续用了该项目最近一段 CLI 会话。 */
      conversation_reused: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...ToolsResponseBaseFields,
      action: z.literal('read_attachment'),
      attachment: ConversationAttachmentRefSchema,
      /** 已按受管图片账本复核的原始字节。 */
      content_base64: NonEmptyStringSchema,
    })
    .strict(),
]);

const CommandsResponseBaseFields = {
  ...SuccessBaseFields,
  command: z.literal('commands'),
} as const;

/** 一条 `linnya` 命令的三种回答；终端照着做，不自己判断命令。 */
export const ConversationControlCommandsResponseSchema = z.discriminatedUnion('status', [
  /** 不用进对话就有结果：帮助、写错的参数、不能从 Linnya 外运行的命令。什么都没有执行。 */
  z
    .object({
      ...CommandsResponseBaseFields,
      status: z.literal('finished'),
      exit_code: NonNegativeIntegerSchema.max(255),
      stdout: z.string(),
      stderr: z.string(),
    })
    .strict(),
  /** 命令要读这些本机文件；终端读出内容，带上 `input_files` 再发一次。 */
  z
    .object({
      ...CommandsResponseBaseFields,
      status: z.literal('input_files_required'),
      paths: z.array(NonEmptyStringSchema).min(1),
    })
    .strict(),
  /** 已在一段对话里开始运行；结果是那次运行里 `linnya_command` 工具卡的数据。 */
  z
    .object({
      ...CommandsResponseBaseFields,
      status: z.literal('accepted'),
      receipt: ConversationControlAcceptedReceiptSchema,
      /** 只给项目时，本次是否续用了该项目最近一段 CLI 会话。 */
      conversation_reused: z.boolean(),
      /**
       * 本会话工作目录的本机绝对路径，输出里的 conversation:/x 对应其中的 x。
       * 只回给同一系统用户的命令行调用方，不写入事件、数据库或前端。
       */
      conversation_directory: NonEmptyStringSchema,
    })
    .strict(),
]);

const ConversationControlAuditTokenTotalsSchema = z
  .object({
    input_tokens: NonNegativeIntegerSchema,
    output_tokens: NonNegativeIntegerSchema,
    total_tokens_reported: OptionalNonnegativeIntegerSchema,
    reasoning_tokens_reported: OptionalNonnegativeIntegerSchema,
    cache_read_tokens_reported: OptionalNonnegativeIntegerSchema,
    cache_write_tokens_reported: OptionalNonnegativeIntegerSchema,
  })
  .strict();

const ConversationControlAuditUsageSchema = ConversationControlAuditTokenTotalsSchema.extend({
  confidence: z.enum(['estimate', 'provider-estimate', 'actual']),
}).strict();

const ConversationControlAuditModelSummarySchema = z
  .object({
    model_id: OpaqueIdSchema,
    calls: NonNegativeIntegerSchema,
    duration_ms: NonNegativeIntegerSchema,
    provider_actual_calls: NonNegativeIntegerSchema,
    estimate_calls: NonNegativeIntegerSchema,
    missing_usage_calls: NonNegativeIntegerSchema,
    actual_tokens: ConversationControlAuditTokenTotalsSchema,
  })
  .strict();

const ConversationControlAuditToolSummarySchema = z
  .object({
    tool_name: OpaqueIdSchema,
    calls: NonNegativeIntegerSchema,
    failed_calls: NonNegativeIntegerSchema,
    duration_ms: NonNegativeIntegerSchema,
    error_codes: z.array(OpaqueIdSchema),
  })
  .strict();

const ConversationControlAuditCompactionOutcomeSchema = z.enum([
  'skipped',
  'completed',
  'failed',
  'insufficient',
  'aborted',
]);

const ConversationControlAuditCompactionEventSchema = z
  .object({
    emitted_at: z.number().finite().nonnegative(),
    model_id: OpaqueIdSchema,
    compaction_index: PositiveIntegerSchema,
    max_compactions_per_run: PositiveIntegerSchema,
    generation_attempted: z.boolean(),
    trigger_ratio: z.number().min(0).max(1),
    target_ratio: z.number().min(0).max(1),
    before_tokens: NonNegativeIntegerSchema,
    input_budget_tokens: NonNegativeIntegerSchema,
    compaction_input_tokens: OptionalNonnegativeIntegerSchema,
    after_tokens: OptionalNonnegativeIntegerSchema,
    replaced_message_count: NonNegativeIntegerSchema,
    replaced_tool_group_count: NonNegativeIntegerSchema,
    kept_tool_group_count: NonNegativeIntegerSchema,
    summary_output_tokens: OptionalNonnegativeIntegerSchema,
    /** 原始摘要 / 被替换区段 token 比率；无效压缩可大于等于 1。 */
    compression_ratio: z.number().nonnegative().optional(),
    usage: ConversationControlAuditUsageSchema.optional(),
    duration_ms: NonNegativeIntegerSchema,
    outcome: ConversationControlAuditCompactionOutcomeSchema,
    suppressed_reason: OpaqueIdSchema.optional(),
    forced_phase_recovery: z.boolean(),
    target_unreachable: z.boolean().optional(),
    error_code: OpaqueIdSchema.optional(),
    failure_reason: OpaqueIdSchema.optional(),
  })
  .strict();

const ConversationControlAuditCompactionRunSchema = z
  .object({
    run_id: OpaqueIdSchema,
    parent_run_id: OpaqueIdSchema.optional(),
    observations: NonNegativeIntegerSchema,
    attempts: NonNegativeIntegerSchema,
    completed: NonNegativeIntegerSchema,
    failed: NonNegativeIntegerSchema,
    insufficient: NonNegativeIntegerSchema,
    aborted: NonNegativeIntegerSchema,
    skipped: NonNegativeIntegerSchema,
    duration_ms: NonNegativeIntegerSchema,
    max_compactions_per_run: PositiveIntegerSchema,
    compaction_input_tokens_reported: OptionalNonnegativeIntegerSchema,
    summary_output_tokens_reported: OptionalNonnegativeIntegerSchema,
    released_tokens_reported: OptionalNonnegativeIntegerSchema,
    provider_actual_calls: NonNegativeIntegerSchema,
    estimate_calls: NonNegativeIntegerSchema,
    missing_usage_calls: NonNegativeIntegerSchema,
    actual_tokens: ConversationControlAuditTokenTotalsSchema,
    events: z.array(ConversationControlAuditCompactionEventSchema),
  })
  .strict();

const ConversationControlAuditRunTerminalReasonSchema = z.enum([
  'completed',
  'awaiting_user',
  'step_budget_forced_completion',
  'step_budget_exhausted',
  'capacity_failed',
  'failed',
  'cancelled',
]);

const ConversationControlAuditRunLifecycleSchema = z
  .object({
    run_id: OpaqueIdSchema,
    parent_run_id: OpaqueIdSchema.optional(),
    terminal_observations: PositiveIntegerSchema,
    phase: z.enum(['completed', 'failed', 'cancelled']),
    steps_used: NonNegativeIntegerSchema,
    max_steps: PositiveIntegerSchema,
    terminal_reason: ConversationControlAuditRunTerminalReasonSchema,
    emitted_at: z.number().finite().nonnegative(),
  })
  .strict();

const ConversationControlAuditRunSchema = z
  .object({
    run_id: OpaqueIdSchema,
    parent_run_id: OpaqueIdSchema.optional(),
    agent_id: OpaqueIdSchema.optional(),
    status: z.enum([
      'pending',
      'running',
      'awaiting_user',
      'paused',
      'completed',
      'failed',
      'cancelled',
    ]),
    started_at: z.number().finite().nonnegative(),
    updated_at: z.number().finite().nonnegative(),
    execution_steps_used: OptionalNonnegativeIntegerSchema,
    run_iterations_used: OptionalNonnegativeIntegerSchema,
    iterations_used: OptionalNonnegativeIntegerSchema,
    error_code: OpaqueIdSchema.optional(),
  })
  .strict();

const ConversationControlAuditToolPairingRecordSchema = z
  .object({
    run_id: OpaqueIdSchema,
    parent_run_id: OpaqueIdSchema.optional(),
    tool_call_id: OpaqueIdSchema,
    tool_name: OpaqueIdSchema,
    pairing_status: z.enum([
      'paired',
      'decision_missing',
      'terminal_missing',
      'duplicate_terminal',
    ]),
    decision_count: NonNegativeIntegerSchema,
    terminal_count: NonNegativeIntegerSchema,
    terminal_status: z.enum(['success', 'error']).optional(),
    name_consistent: z.boolean(),
  })
  .strict();

const ConversationControlAuditCommandProcessExitSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_started') }).strict(),
  z
    .object({
      status: z.literal('observed'),
      exit_code: z.number().int().safe().nullable(),
      signal: NonEmptyStringSchema.nullable(),
    })
    .strict(),
  z
    .object({
      status: z.literal('unavailable'),
      reason: z.enum(['runtime_lost', 'platform_not_reported']),
    })
    .strict(),
]);

const ConversationControlAuditCommandTerminalFields = {
  run_id: OpaqueIdSchema,
  tool_call_id: OpaqueIdSchema,
  command_execution_id: OpaqueIdSchema,
  terminal_observations: PositiveIntegerSchema,
  process_exit: ConversationControlAuditCommandProcessExitSchema,
  emitted_at: z.number().finite().nonnegative(),
} as const;

const ConversationControlAuditCommandTerminalSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      ...ConversationControlAuditCommandTerminalFields,
      outcome: z.literal('execution_ended'),
      termination_cause: z.enum(['natural_exit', 'user_cancelled', 'hard_timeout', 'owner_ended']),
    })
    .strict(),
  z
    .object({
      ...ConversationControlAuditCommandTerminalFields,
      outcome: z.literal('runtime_failure'),
      runtime_failure_code: OpaqueIdSchema,
    })
    .strict(),
]);

export const ConversationControlAuditResponseSchema = z
  .object({
    ...SuccessBaseFields,
    command: z.literal('audit'),
    conversation_id: OpaqueIdSchema,
    requested_run_id: OpaqueIdSchema.optional(),
    generated_at: z.number().finite().nonnegative(),
    completeness: z
      .object({
        run_registry: z.literal('complete'),
        event_store: z.literal('complete'),
        telemetry: z.literal('best_effort'),
        telemetry_retention_days: PositiveIntegerSchema,
      })
      .strict(),
    source_window: z
      .object({
        telemetry_events: NonNegativeIntegerSchema,
        event_facts: NonNegativeIntegerSchema,
        earliest_telemetry_at: z.number().finite().nonnegative().optional(),
        latest_telemetry_at: z.number().finite().nonnegative().optional(),
      })
      .strict(),
    runs: z.array(ConversationControlAuditRunSchema),
    llm: z
      .object({
        calls: NonNegativeIntegerSchema,
        duration_ms: NonNegativeIntegerSchema,
        provider_actual_calls: NonNegativeIntegerSchema,
        estimate_calls: NonNegativeIntegerSchema,
        missing_usage_calls: NonNegativeIntegerSchema,
        actual_tokens: ConversationControlAuditTokenTotalsSchema,
        by_model: z.array(ConversationControlAuditModelSummarySchema),
      })
      .strict(),
    tools: z
      .object({
        calls: NonNegativeIntegerSchema,
        failed_calls: NonNegativeIntegerSchema,
        duration_ms: NonNegativeIntegerSchema,
        by_tool: z.array(ConversationControlAuditToolSummarySchema),
      })
      .strict(),
    tool_pairing: z
      .object({
        complete: z.boolean(),
        paired: NonNegativeIntegerSchema,
        decision_missing: NonNegativeIntegerSchema,
        terminal_missing: NonNegativeIntegerSchema,
        duplicate_terminal: NonNegativeIntegerSchema,
        name_mismatches: NonNegativeIntegerSchema,
        records: z.array(ConversationControlAuditToolPairingRecordSchema),
      })
      .strict(),
    commands: z
      .object({
        executions: NonNegativeIntegerSchema,
        terminal_observations: NonNegativeIntegerSchema,
        nonzero_exit_executions: NonNegativeIntegerSchema,
        runtime_failure_executions: NonNegativeIntegerSchema,
        by_execution: z.array(ConversationControlAuditCommandTerminalSchema),
      })
      .strict(),
    workspace_documents: ConversationControlAuditWorkspaceDocumentsSchema,
    llm_responses: ConversationControlAuditLlmResponsesSchema,
    context_compaction: z
      .object({
        observations: NonNegativeIntegerSchema,
        attempts: NonNegativeIntegerSchema,
        completed: NonNegativeIntegerSchema,
        failed: NonNegativeIntegerSchema,
        insufficient: NonNegativeIntegerSchema,
        aborted: NonNegativeIntegerSchema,
        skipped: NonNegativeIntegerSchema,
        duration_ms: NonNegativeIntegerSchema,
        compaction_input_tokens_reported: OptionalNonnegativeIntegerSchema,
        summary_output_tokens_reported: OptionalNonnegativeIntegerSchema,
        released_tokens_reported: OptionalNonnegativeIntegerSchema,
        provider_actual_calls: NonNegativeIntegerSchema,
        estimate_calls: NonNegativeIntegerSchema,
        missing_usage_calls: NonNegativeIntegerSchema,
        actual_tokens: ConversationControlAuditTokenTotalsSchema,
        by_run: z.array(ConversationControlAuditCompactionRunSchema),
      })
      .strict(),
    run_lifecycle: z
      .object({
        by_run: z.array(ConversationControlAuditRunLifecycleSchema),
      })
      .strict(),
  })
  .strict();

export const ConversationControlErrorCodeSchema = z.enum([
  'invalid_request',
  'app_not_running',
  'stale_connection',
  'source_mismatch',
  'protocol_incompatible',
  'unauthorized',
  'capability_unavailable',
  'skill_conflict',
  'project_name_conflict',
  'project_not_found',
  'project_not_empty',
  'project_delete_blocked',
  'conversation_busy',
  'no_active_run',
  'run_not_found',
  'run_mismatch',
  'interaction_mismatch',
  // 外部调用方提交了“允许”，但当前只有用户本人能批准命令。
  'approval_requires_user',
  'result_unavailable',
  'unsupported_runtime_state',
  // CLI 等待的运行以取消结束（用户停止、stop 命令、插件安装或升级取消在途运行），不是内部错误。
  // 只由 CLI 在等到 cancelled 终态时给出，Host 不返回。
  'run_cancelled',
  'transport_failure',
  'internal_error',
]);

export type ConversationControlErrorCode = z.infer<typeof ConversationControlErrorCodeSchema>;

export const ConversationControlErrorResponseSchema = z
  .object({
    schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
    ok: z.literal(false),
    connection: ConversationControlConnectionContextSchema.optional(),
    command: z
      .enum([
        'skills',
        'send',
        'models',
        'projects',
        'list',
        'messages',
        'status',
        'resume',
        'respond',
        'stop',
        'result',
        'audit',
        'audit_level',
        'tools',
        'commands',
        'command_approvals',
        'decisions',
      ])
      .optional(),
    error: z
      .object({
        code: ConversationControlErrorCodeSchema,
        message: TrimmedStringSchema,
        retryable: z.boolean(),
      })
      .strict(),
  })
  .strict();

export const ConversationControlCommandResponseSchema = z.union([
  ConversationControlSkillsResponseSchema,
  ConversationControlSendResponseSchema,
  ConversationControlModelsResponseSchema,
  ConversationControlProjectsResponseSchema,
  ConversationControlListResponseSchema,
  ConversationControlMessagesResponseSchema,
  ConversationControlStatusResponseSchema,
  ConversationControlResumeResponseSchema,
  ConversationControlRespondResponseSchema,
  ConversationControlStopResponseSchema,
  ConversationControlResultResponseSchema,
  ConversationControlAuditResponseSchema,
  ConversationControlAuditLevelResponseSchema,
  ConversationControlToolsResponseSchema,
  ConversationControlCommandsResponseSchema,
  ConversationControlCommandApprovalsResponseSchema,
  ConversationControlDecisionsResponseSchema,
  ConversationControlErrorResponseSchema,
]);

export type ConversationControlSendResponse = z.infer<typeof ConversationControlSendResponseSchema>;
export type ConversationControlModelSummary = z.infer<typeof ConversationControlModelSummarySchema>;
export type ConversationControlModelsResponse = z.infer<
  typeof ConversationControlModelsResponseSchema
>;
export type ConversationControlListResponse = z.infer<typeof ConversationControlListResponseSchema>;
export type ConversationControlMessagesResponse = z.infer<
  typeof ConversationControlMessagesResponseSchema
>;
export type ConversationControlStatusResponse = z.infer<
  typeof ConversationControlStatusResponseSchema
>;
export type ConversationControlProgressFrame = z.infer<
  typeof ConversationControlProgressFrameSchema
>;
export type ConversationControlResumeResponse = z.infer<
  typeof ConversationControlResumeResponseSchema
>;
export type ConversationControlRespondResponse = z.infer<
  typeof ConversationControlRespondResponseSchema
>;
export type ConversationControlStopResponse = z.infer<typeof ConversationControlStopResponseSchema>;
export type ConversationControlResultResponse = z.infer<
  typeof ConversationControlResultResponseSchema
>;
export type ConversationControlAuditResponse = z.infer<
  typeof ConversationControlAuditResponseSchema
>;
export type ConversationControlToolDescriptor = z.infer<
  typeof ConversationControlToolDescriptorSchema
>;
export type ConversationControlToolSummary = z.infer<
  typeof ConversationControlToolSummarySchema
>;
export type ConversationControlToolsResponse = z.infer<
  typeof ConversationControlToolsResponseSchema
>;
export type ConversationControlCommandsResponse = z.infer<
  typeof ConversationControlCommandsResponseSchema
>;
export type ConversationControlErrorResponse = z.infer<
  typeof ConversationControlErrorResponseSchema
>;
export type ConversationControlCommandResponse = z.infer<
  typeof ConversationControlCommandResponseSchema
>;
