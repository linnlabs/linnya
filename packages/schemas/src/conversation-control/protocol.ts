import { z } from 'zod';
import { PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';
import { ConversationControlInstanceSchema } from './auditControl';

export const CONVERSATION_CONTROL_SCHEMA_VERSION = 1 as const;
export const CONVERSATION_CONTROL_PROTOCOL_VERSION = 11 as const;
export const CONVERSATION_CONTROL_BRIDGE_PATH = '/api/v1/conversation-control' as const;
export const CONVERSATION_CONTROL_TOKEN_HEADER = 'x-linnya-cli-token' as const;
export const CONVERSATION_CONTROL_CONNECTION_FILE_ENV = 'LINNYA_CLI_CONNECTION_FILE' as const;
export const CONVERSATION_CONTROL_CONNECTION_FILE_NAME = 'conversation-control-v1.json' as const;

export const ConversationControlCapabilitySchema = z.enum([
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
]);

export type ConversationControlCapability = z.infer<
  typeof ConversationControlCapabilitySchema
>;

/** 当前 App 实例写给同一系统用户的私有连接描述。 */
export const ConversationControlConnectionDescriptorSchema = z
  .object({
    protocol_version: z.literal(CONVERSATION_CONTROL_PROTOCOL_VERSION),
    app_instance_id: TrimmedStringSchema,
    pid: PositiveIntegerSchema,
    host: z.literal('127.0.0.1'),
    port: z.number().int().min(1).max(65_535),
    session_token: z.string().regex(/^[a-f0-9]{64}$/),
    created_at: z.number().finite().nonnegative(),
    updated_at: z.number().finite().nonnegative(),
  })
  .strict();

export type ConversationControlConnectionDescriptor = z.infer<
  typeof ConversationControlConnectionDescriptorSchema
>;

export const ConversationControlHandshakeRequestSchema = z
  .object({
    protocol_version: z.literal(CONVERSATION_CONTROL_PROTOCOL_VERSION),
    client_name: z.literal('linnya-cli'),
    client_version: TrimmedStringSchema,
  })
  .strict();

export type ConversationControlHandshakeRequest = z.infer<
  typeof ConversationControlHandshakeRequestSchema
>;

export const ConversationControlHandshakeResponseSchema = z
  .object({
    schema_version: z.literal(CONVERSATION_CONTROL_SCHEMA_VERSION),
    protocol_version: z.literal(CONVERSATION_CONTROL_PROTOCOL_VERSION),
    app_instance_id: TrimmedStringSchema,
    app_version: TrimmedStringSchema,
    instance: ConversationControlInstanceSchema,
    // 能力公告是可扩展名称集合。未知名称不授予执行权限；旧客户端仍能使用认识的命令。
    // command DTO 继续使用封闭联合，破坏性 wire 变化必须提升 protocol_version。
    capabilities: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).max(128),
    limits: z
      .object({
        max_request_bytes: PositiveIntegerSchema,
        max_message_chars: PositiveIntegerSchema,
        max_page_size: PositiveIntegerSchema,
        min_watch_interval_ms: PositiveIntegerSchema,
        max_watch_timeout_ms: PositiveIntegerSchema,
      })
      .strict(),
  })
  .strict();

export type ConversationControlHandshakeResponse = z.infer<
  typeof ConversationControlHandshakeResponseSchema
>;
