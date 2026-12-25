import { z } from 'zod';
import { NonEmptyStringSchema, PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

import {
  ConversationFileLocatorSchema,
  FileLocatorSchema,
  HostFileLocatorSchema,
  WorkspaceFileLocatorSchema,
} from '../file-locator';

export const CONVERSATION_FILE_LINK_RESOLVE_CHANNEL = 'conversation-file-link:resolve' as const;
export const CONVERSATION_FILE_LINK_REVEAL_CHANNEL = 'conversation-file-link:reveal' as const;

export const ConversationFileLinkResolveRequestSchema = z.object({
  conversation_id: TrimmedStringSchema,
  locator: FileLocatorSchema,
}).strict();

export const ConversationFileLinkRevealRequestSchema = z.object({
  conversation_id: TrimmedStringSchema,
  locator: z.union([ConversationFileLocatorSchema, HostFileLocatorSchema]),
}).strict();

export const CONVERSATION_FILE_LINK_OPEN_CHANNEL = 'conversation-file-link:open' as const;
export const ConversationFileLinkOpenRequestSchema = ConversationFileLinkRevealRequestSchema;
export type ConversationFileLinkOpenRequest = z.infer<typeof ConversationFileLinkOpenRequestSchema>;
export const ConversationFileLinkOpenResultSchema = z.enum(['opened', 'revealed']);
export type ConversationFileLinkOpenResult = z.infer<typeof ConversationFileLinkOpenResultSchema>;

/** 对话图片的读取请求。地址里只有所属对话和 locator，每次读取都由后端重新核对。 */
export const ConversationFileImageRequestSchema = z.object({
  conversation_id: TrimmedStringSchema,
  locator: ConversationFileLocatorSchema,
}).strict();

/** 能在回答里直接显示的图片。尺寸只来自文件头，用来在图片读完之前留好位置。 */
export const ConversationFileImageSchema = z.object({
  width: PositiveIntegerSchema,
  height: PositiveIntegerSchema,
  /** 文件内容换过就会变；页面据此知道同名文件已被覆盖。 */
  revision: NonEmptyStringSchema,
}).strict();

export const ConversationFileLinkIssueCodeSchema = z.enum([
  'target_missing',
  'target_not_regular_file',
  'os_access_denied',
  'conversation_project_missing',
  'workspace_target_not_openable',
]);

const ConversationFileLinkIssueSchema = z.object({
  state: z.enum(['missing', 'unavailable']),
  locator: FileLocatorSchema,
  issue_code: ConversationFileLinkIssueCodeSchema,
}).strict();

const ConversationWorkspaceFileLinkResolutionSchema = z.object({
  state: z.literal('ready'),
  kind: z.literal('workspace'),
  locator: WorkspaceFileLocatorSchema,
  project_id: NonEmptyStringSchema,
  document_id: NonEmptyStringSchema,
  node_type: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  parent_id: NonEmptyStringSchema.nullable(),
}).strict();

const ConversationWorkDirectoryFileLinkResolutionSchema = z.object({
  state: z.literal('ready'),
  kind: z.literal('conversation'),
  locator: ConversationFileLocatorSchema,
  file_name: NonEmptyStringSchema,
  /** null：不是支持的图片格式、文件头损坏或超出上限，只能显示成文件链接。 */
  image: ConversationFileImageSchema.nullable(),
}).strict();

const ConversationHostFileLinkResolutionSchema = z.object({
  state: z.literal('ready'),
  kind: z.literal('file'),
  locator: HostFileLocatorSchema,
  file_name: NonEmptyStringSchema,
}).strict();

export const ConversationFileLinkResolutionSchema = z.union([
  ConversationWorkspaceFileLinkResolutionSchema,
  ConversationWorkDirectoryFileLinkResolutionSchema,
  ConversationHostFileLinkResolutionSchema,
  ConversationFileLinkIssueSchema,
]);

export type ConversationFileLinkResolveRequest = z.infer<
  typeof ConversationFileLinkResolveRequestSchema
>;
export type ConversationFileLinkRevealRequest = z.infer<
  typeof ConversationFileLinkRevealRequestSchema
>;
export type ConversationFileImageRequest = z.infer<typeof ConversationFileImageRequestSchema>;
export type ConversationFileImage = z.infer<typeof ConversationFileImageSchema>;
export type ConversationFileLinkIssueCode = z.infer<
  typeof ConversationFileLinkIssueCodeSchema
>;
export type ConversationFileLinkResolution = z.infer<
  typeof ConversationFileLinkResolutionSchema
>;
