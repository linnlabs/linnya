import { ConversationControlDecisionsRequestSchema } from './decisions';
import { ConversationControlSkillsRequestSchema } from './skills';
import { ConversationControlProjectsRequestSchema } from './projects';
import { z } from 'zod';
import { NonNegativeIntegerSchema, PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';
import { ConversationControlAuditLevelRequestSchema } from './auditControl';
import { ConversationControlCommandApprovalsRequestSchema } from './commandApprovals';
import { JsonValueSchema } from '../json-value';
import { ConversationSelectedAgentIdSchema } from '../conversation/selected-agent';
import { ExternalExecutorNameSchema } from '../conversation/external-sender';
import { CONVERSATION_CONTROL_SCHEMA_VERSION } from './protocol';
import { RESEARCH_AGENT_ID, ResearchRunArgsSchema } from '../tools/research-run';

const CommandBaseFields = {
  schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
} as const;

const OpaqueIdSchema = TrimmedStringSchema;

/**
 * 发起这次调用的外部 Agent 自报的名称。只用来在对话和改动记录里标出是谁，
 * 不参与任何权限判断；不给时界面显示入口名 Linnya CLI。
 */
const ExecutorFields = {
  executor_name: ExternalExecutorNameSchema.optional(),
} as const;

export const ConversationControlSendRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('send'),
    message: TrimmedStringSchema.max(200_000),
    conversation_id: OpaqueIdSchema.optional(),
    project_id: OpaqueIdSchema.optional(),
    selected_agent_id: ConversationSelectedAgentIdSchema.optional(),
    model_id: OpaqueIdSchema.optional(),
    image_generation_model_id: OpaqueIdSchema.optional(),
    reasoning_effort: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
    research_scope: ResearchRunArgsSchema.optional(),
    ...ExecutorFields,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.research_scope && value.selected_agent_id !== RESEARCH_AGENT_ID) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['research_scope'], message: 'Research scope requires the explicit research_v1 Agent selection' });
    }
  });

export const ConversationControlListRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('list'),
    limit: z.number().int().min(1).max(100).default(30),
    cursor: OpaqueIdSchema.optional(),
    search: TrimmedStringSchema.max(500).optional(),
    project_id: OpaqueIdSchema.optional(),
  })
  .strict();

export const ConversationControlModelsRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('models'),
  })
  .strict();

const MessagesRequestBaseFields = {
  ...CommandBaseFields,
  command: z.literal('messages'),
  conversation_id: OpaqueIdSchema,
  limit: z.number().int().min(1).max(200).default(80),
} as const;

export const ConversationControlMessagesRequestSchema = z.discriminatedUnion('window', [
  z
    .object({
      ...MessagesRequestBaseFields,
      window: z.literal('tail'),
    })
    .strict(),
  z
    .object({
      ...MessagesRequestBaseFields,
      window: z.literal('before'),
      cursor: PositiveIntegerSchema,
    })
    .strict(),
  z
    .object({
      ...MessagesRequestBaseFields,
      window: z.literal('after'),
      cursor: PositiveIntegerSchema,
    })
    .strict(),
]);

export const ConversationControlStatusRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('status'),
    conversation_id: OpaqueIdSchema,
    expected_run_id: OpaqueIdSchema.optional(),
  })
  .strict();

/**
 * 恢复 settled pause 必须钉住一次明确观察到的 execution 与更新时间。
 * expected_run_id 也保持必填，避免“当前 run”在读取与写入之间漂移。
 */
export const ConversationControlResumeRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('resume'),
    conversation_id: OpaqueIdSchema,
    expected_run_id: OpaqueIdSchema,
    expected_execution_id: OpaqueIdSchema,
    expected_updated_at: NonNegativeIntegerSchema,
  })
  .strict();

export const ConversationControlInteractionResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('approve') }).strict(),
  z.object({ kind: z.literal('skip') }).strict(),
  z.object({ kind: z.literal('submit'), value: JsonValueSchema }).strict(),
  z.object({ kind: z.literal('modify'), value: JsonValueSchema }).strict(),
]);

export const ConversationControlRespondRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('respond'),
    conversation_id: OpaqueIdSchema,
    expected_interaction_id: OpaqueIdSchema,
    response: ConversationControlInteractionResponseSchema,
    project_id: OpaqueIdSchema.optional(),
  })
  .strict();

export const ConversationControlStopRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('stop'),
    conversation_id: OpaqueIdSchema,
    expected_run_id: OpaqueIdSchema.optional(),
    reason: TrimmedStringSchema.max(500),
  })
  .strict();

export const ConversationControlResultRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('result'),
    conversation_id: OpaqueIdSchema,
    run_id: OpaqueIdSchema.optional(),
  })
  .strict();

export const ConversationControlAuditRequestSchema = z
  .object({
    ...CommandBaseFields,
    command: z.literal('audit'),
    conversation_id: OpaqueIdSchema,
    run_id: OpaqueIdSchema.optional(),
  })
  .strict();

export const CONVERSATION_CONTROL_WORKSPACE_TOOL_NAMES = [
  'list_files',
  'read_file',
  'grep',
  'write_file',
  'edit_file',
] as const;

/** 调用已启用插件自己的命令（与 Linnya Shell 里的 linnya-<plugin> 同一合同），默认开放。 */
export const CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME = 'plugin_cli' as const;

/** 外部命令行调用安全无模型的 Linnya Core CLI 子集（默认开放白名单子命令）。 */
export const CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME = 'core_cli' as const;

export const ConversationControlToolNameSchema = z.enum(
  [
    ...CONVERSATION_CONTROL_WORKSPACE_TOOL_NAMES,
    CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME,
    CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME,
    'web_search',
    'web_read',
    'image_search',
    'tool_output_read',
  ],
);

const ToolsRequestBaseFields = {
  ...CommandBaseFields,
  command: z.literal('tools'),
} as const;

export const ConversationControlToolsListRequestSchema = z.object({
  ...ToolsRequestBaseFields,
  action: z.literal('list'),
}).strict();

export const ConversationControlToolsDescribeRequestSchema = z.object({
  ...ToolsRequestBaseFields,
  action: z.literal('describe'),
  tool_name: ConversationControlToolNameSchema,
}).strict();

export const ConversationControlToolsCallRequestSchema = z.object({
  ...ToolsRequestBaseFields,
  action: z.literal('call'),
  tool_name: ConversationControlToolNameSchema,
  args: z.record(z.string(), JsonValueSchema),
  conversation_id: OpaqueIdSchema.optional(),
  project_id: OpaqueIdSchema.optional(),
  /** 只给项目时默认续用该项目最近一段 CLI 会话；为 true 时总是新建。 */
  new_session: z.boolean().optional(),
  ...ExecutorFields,
}).strict().superRefine((request, ctx) => {
  if (!request.conversation_id && !request.project_id) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['conversation_id'],
      message: 'tool call requires conversation_id or project_id',
    });
  }
  if (request.new_session && request.conversation_id) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['new_session'],
      message: 'new_session cannot be combined with conversation_id',
    });
  }
});

/**
 * 读取本会话某条工具消息附带的图片原件。CLI 不运行模型，工具结果里的图片交给调用方自己查看；
 * 只认该消息已登记的附件，不能按任意 asset ID 读取。
 */
export const ConversationControlToolsReadAttachmentRequestSchema = z.object({
  ...ToolsRequestBaseFields,
  action: z.literal('read_attachment'),
  conversation_id: OpaqueIdSchema,
  message_id: OpaqueIdSchema,
  attachment_id: OpaqueIdSchema,
}).strict();

/** 当前 Host 生命周期内的临时开放；省略 enabled 只查询，不修改状态。 */
export const ConversationControlWebToolAccessRequestSchema = z.object({
  ...ToolsRequestBaseFields,
  action: z.literal('web_access'),
  enabled: z.boolean().optional(),
}).strict();

export const ConversationControlToolsRequestSchema = z.union([
  ConversationControlToolsListRequestSchema,
  ConversationControlToolsDescribeRequestSchema,
  ConversationControlToolsCallRequestSchema,
  ConversationControlToolsReadAttachmentRequestSchema,
  ConversationControlWebToolAccessRequestSchema,
]);

// messages 自身按 window 判别，因此顶层使用 union；每个分支仍是 strict schema。
export const ConversationControlCommandRequestSchema = z.union([
  ConversationControlSkillsRequestSchema,
  ConversationControlSendRequestSchema,
  ConversationControlModelsRequestSchema,
  ConversationControlProjectsRequestSchema,
  ConversationControlListRequestSchema,
  ConversationControlMessagesRequestSchema,
  ConversationControlStatusRequestSchema,
  ConversationControlResumeRequestSchema,
  ConversationControlRespondRequestSchema,
  ConversationControlStopRequestSchema,
  ConversationControlResultRequestSchema,
  ConversationControlAuditRequestSchema,
  ConversationControlAuditLevelRequestSchema,
  ConversationControlToolsRequestSchema,
  ConversationControlCommandApprovalsRequestSchema,
  ConversationControlDecisionsRequestSchema,
]);

export type ConversationControlSendRequest = z.infer<
  typeof ConversationControlSendRequestSchema
>;
export type ConversationControlListRequest = z.infer<
  typeof ConversationControlListRequestSchema
>;
export type ConversationControlModelsRequest = z.infer<
  typeof ConversationControlModelsRequestSchema
>;
export type ConversationControlMessagesRequest = z.infer<
  typeof ConversationControlMessagesRequestSchema
>;
export type ConversationControlStatusRequest = z.infer<
  typeof ConversationControlStatusRequestSchema
>;
export type ConversationControlResumeRequest = z.infer<
  typeof ConversationControlResumeRequestSchema
>;
export type ConversationControlRespondRequest = z.infer<
  typeof ConversationControlRespondRequestSchema
>;
export type ConversationControlStopRequest = z.infer<
  typeof ConversationControlStopRequestSchema
>;
export type ConversationControlResultRequest = z.infer<
  typeof ConversationControlResultRequestSchema
>;
export type ConversationControlAuditRequest = z.infer<
  typeof ConversationControlAuditRequestSchema
>;
export type ConversationControlToolName = z.infer<
  typeof ConversationControlToolNameSchema
>;
export type ConversationControlToolsRequest = z.infer<
  typeof ConversationControlToolsRequestSchema
>;
export type ConversationControlCommandRequest = z.infer<
  typeof ConversationControlCommandRequestSchema
>;
