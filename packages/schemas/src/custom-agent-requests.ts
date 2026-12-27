import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import * as z from 'zod';
import {
  CustomAgentChangeActorSchema,
  CustomAgentColorSchema,
  CustomAgentDefinitionSchema,
  CustomAgentFieldSchema,
  CustomAgentIconSchema,
  CustomAgentSchema,
  CustomAgentVersionSchema,
} from './custom-agents';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

/**
 * 界面读写自定义 Agent 的请求与结果。写操作的修改人由 App Server 记为 `{ kind: 'user' }`，
 * 请求里不接收执行者；业务失败沿用 custom-agents domain 的判别联合。
 */

export const CUSTOM_AGENTS_LIST_CHANNEL = 'custom-agents:list' as const;
export const CUSTOM_AGENTS_GET_CHANNEL = 'custom-agents:get' as const;
export const CUSTOM_AGENTS_CREATE_CHANNEL = 'custom-agents:create' as const;
export const CUSTOM_AGENTS_UPDATE_CHANNEL = 'custom-agents:update' as const;
export const CUSTOM_AGENTS_DELETE_CHANNEL = 'custom-agents:delete' as const;
export const CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL = 'custom-agents:restore-deleted' as const;
export const CUSTOM_AGENTS_LIST_DELETED_CHANNEL = 'custom-agents:list-deleted' as const;
export const CUSTOM_AGENTS_VERSIONS_CHANNEL = 'custom-agents:versions' as const;
export const CUSTOM_AGENTS_VERSION_CHANNEL = 'custom-agents:version' as const;
export const CUSTOM_AGENTS_RESTORE_VERSION_CHANNEL = 'custom-agents:restore-version' as const;
export const CONVERSATION_RUN_CUSTOM_AGENTS_CHANNEL = 'conversation-run-custom-agents:list' as const;
export const CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL = 'conversation-run-custom-agents:undo' as const;

/** Agent 或版本变化后的失效通知，不带内容。 */
export const CUSTOM_AGENTS_CHANGED_CHANNEL = 'custom-agents:changed' as const;

const IdSchema = TrimmedStringSchema;
const EpochMsSchema = NonNegativeIntegerSchema;
const VersionSchema = z.number().int().min(1);

const DefinitionFields = CustomAgentDefinitionSchema.shape;

export const CustomAgentListItemSchema = z.strictObject({
  id: IdSchema,
  version: VersionSchema,
  name: DefinitionFields.name,
  description: DefinitionFields.description,
  icon: CustomAgentIconSchema,
  color: CustomAgentColorSchema,
  project_ids: DefinitionFields.projectIds,
  model: DefinitionFields.model,
  permission_cap: DefinitionFields.permissionCap,
  updated_at: EpochMsSchema,
  invocable: DefinitionFields.invocable,
  can_delegate: DefinitionFields.canDelegate,
}).strict();

export const CustomAgentDeletedListItemSchema = z.strictObject({
  ...CustomAgentListItemSchema.shape,
  deleted_at: EpochMsSchema,
}).strict();

export const CustomAgentListRequestSchema = z.strictObject({}).strict();
export const CustomAgentListResultSchema = z.strictObject({
  agents: z.array(CustomAgentListItemSchema),
}).strict();

export const CustomAgentListDeletedRequestSchema = z.strictObject({}).strict();
export const CustomAgentListDeletedResultSchema = z.strictObject({
  agents: z.array(CustomAgentDeletedListItemSchema),
}).strict();

export const CustomAgentGetRequestSchema = z.strictObject({ id: IdSchema }).strict();

export const CustomAgentDetailSchema = z.strictObject({
  id: IdSchema,
  version: VersionSchema,
  definition: CustomAgentDefinitionSchema,
  created_by: CustomAgentChangeActorSchema,
  created_at: EpochMsSchema,
  updated_by: CustomAgentChangeActorSchema,
  updated_at: EpochMsSchema,
  deleted_at: EpochMsSchema.nullable(),
}).strict();

export const CustomAgentTombstoneSchema = z.strictObject({
  id: IdSchema,
  name: NonEmptyStringSchema,
  icon: CustomAgentIconSchema,
  color: CustomAgentColorSchema,
  deleted_at: EpochMsSchema,
}).strict();

export const CustomAgentGetResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), agent: CustomAgentDetailSchema }).strict(),
  z.strictObject({ status: z.literal('deleted'), agent: CustomAgentDetailSchema }).strict(),
  z.strictObject({ status: z.literal('purged'), agent: CustomAgentTombstoneSchema }).strict(),
  z.strictObject({ status: z.literal('not_found') }).strict(),
]);

export const CustomAgentCreateRequestSchema = z.strictObject({
  definition: CustomAgentDefinitionSchema,
}).strict();

export const CustomAgentUpdateRequestSchema = z.strictObject({
  id: IdSchema,
  expected_version: VersionSchema,
  definition: CustomAgentDefinitionSchema,
}).strict();

export const CustomAgentDeleteRequestSchema = z.strictObject({ id: IdSchema }).strict();

export const CustomAgentRestoreDeletedRequestSchema = z.strictObject({
  id: IdSchema,
  name: CustomAgentDefinitionSchema.shape.name.optional(),
}).strict();

export const CustomAgentVersionsRequestSchema = z.strictObject({ id: IdSchema }).strict();

export const CustomAgentVersionSummarySchema = z.strictObject({
  version: VersionSchema,
  created_at: EpochMsSchema,
  changed_by: CustomAgentChangeActorSchema,
  restored: z.boolean(),
}).strict();

export const CustomAgentVersionsResultSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('ok'),
    versions: z.array(CustomAgentVersionSummarySchema),
  }).strict(),
  z.strictObject({ status: z.literal('purged'), agent: CustomAgentTombstoneSchema }).strict(),
  z.strictObject({ status: z.literal('not_found') }).strict(),
]);

export const CustomAgentVersionRequestSchema = z.strictObject({
  id: IdSchema,
  version: VersionSchema,
}).strict();

export const CustomAgentVersionResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), version: CustomAgentVersionSchema }).strict(),
  z.strictObject({ status: z.literal('purged'), agent: CustomAgentTombstoneSchema }).strict(),
  z.strictObject({ status: z.literal('not_found') }).strict(),
]);

export const CustomAgentRestoreVersionRequestSchema = z.strictObject({
  id: IdSchema,
  version: VersionSchema,
  expected_version: VersionSchema,
}).strict();

const failureSchemas = [
  z.strictObject({ status: z.literal('failed'), code: z.literal('name_conflict'), name: NonEmptyStringSchema }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('version_conflict'), currentVersion: VersionSchema }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('not_found') }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('deleted'), deletedAt: EpochMsSchema }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('purged') }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('restore_expired'), deletedAt: EpochMsSchema }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('not_deleted') }).strict(),
  z.strictObject({
    status: z.literal('failed'),
    code: z.literal('project_not_found'),
    projectIds: z.array(IdSchema),
  }).strict(),
] as const;

const baseFailures = z.discriminatedUnion('code', failureSchemas);

export const CustomAgentMutationResultSchema = z.union([
  z.strictObject({ status: z.literal('ok'), agent: CustomAgentSchema }).strict(),
  baseFailures,
]);

export const ConversationRunCustomAgentsRequestSchema = z.strictObject({
  conversation_id: IdSchema,
  root_run_ids: z.array(IdSchema).min(1).max(20),
}).strict();

export const ConversationRunCustomAgentSchema = z.strictObject({
  agent_id: IdSchema,
  name: NonEmptyStringSchema,
  icon: CustomAgentIconSchema,
  color: CustomAgentColorSchema,
  action: z.enum(['created', 'updated']),
  changed_fields: z.array(CustomAgentFieldSchema),
  deleted: z.boolean(),
  can_undo: z.boolean(),
  /** 这一轮的修改已经被撤回到改之前那一版；新建被撤销看 deleted。 */
  undone: z.boolean(),
}).strict();

export const ConversationRunCustomAgentsResultSchema = z.strictObject({
  agents: z.array(ConversationRunCustomAgentSchema),
}).strict();

export const ConversationRunCustomAgentsUndoRequestSchema = z.strictObject({
  conversation_id: IdSchema,
  root_run_ids: z.array(IdSchema).min(1).max(20),
  agent_id: IdSchema,
}).strict();

export const ConversationRunCustomAgentsUndoResultSchema = z.union([
  z.strictObject({ status: z.literal('ok'), agent: CustomAgentSchema }).strict(),
  z.discriminatedUnion('code', [
    ...failureSchemas,
    z.strictObject({ status: z.literal('failed'), code: z.literal('changed_later') }).strict(),
  ]),
]);

export type CustomAgentListItem = z.infer<typeof CustomAgentListItemSchema>;
export type CustomAgentDetail = z.infer<typeof CustomAgentDetailSchema>;
export type CustomAgentGetResult = z.infer<typeof CustomAgentGetResultSchema>;
export type CustomAgentListResult = z.infer<typeof CustomAgentListResultSchema>;
export type CustomAgentMutationResult = z.infer<typeof CustomAgentMutationResultSchema>;
export type ConversationRunCustomAgentsRequest = z.infer<typeof ConversationRunCustomAgentsRequestSchema>;
export type ConversationRunCustomAgent = z.infer<typeof ConversationRunCustomAgentSchema>;
export type ConversationRunCustomAgentsResult = z.infer<typeof ConversationRunCustomAgentsResultSchema>;
export type ConversationRunCustomAgentsUndoRequest = z.infer<typeof ConversationRunCustomAgentsUndoRequestSchema>;
export type ConversationRunCustomAgentsUndoResult = z.infer<typeof ConversationRunCustomAgentsUndoResultSchema>;

export type CustomAgentGetRequest = z.infer<typeof CustomAgentGetRequestSchema>;
export type CustomAgentCreateRequest = z.infer<typeof CustomAgentCreateRequestSchema>;
export type CustomAgentUpdateRequest = z.infer<typeof CustomAgentUpdateRequestSchema>;
export type CustomAgentDeleteRequest = z.infer<typeof CustomAgentDeleteRequestSchema>;
export type CustomAgentRestoreDeletedRequest = z.infer<typeof CustomAgentRestoreDeletedRequestSchema>;
export type CustomAgentListDeletedResult = z.infer<typeof CustomAgentListDeletedResultSchema>;
export type CustomAgentVersionsRequest = z.infer<typeof CustomAgentVersionsRequestSchema>;
export type CustomAgentVersionsResult = z.infer<typeof CustomAgentVersionsResultSchema>;
export type CustomAgentVersionRequest = z.infer<typeof CustomAgentVersionRequestSchema>;
export type CustomAgentVersionResult = z.infer<typeof CustomAgentVersionResultSchema>;
export type CustomAgentRestoreVersionRequest = z.infer<typeof CustomAgentRestoreVersionRequestSchema>;
