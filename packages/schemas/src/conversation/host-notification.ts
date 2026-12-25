import { z } from 'zod';
import { NonEmptyStringSchema, TrimmedStringSchema } from '../scalar-schemas';
import { UserFacingMessageParamValueSchema } from '../user-facing-message';
import { ConversationAgentWorkSchema, ConversationContextUsageSchema } from './message-metadata';

export const HOST_NOTIFICATION_KIND = 'host-notification';
const messageKey = TrimmedStringSchema;

/** 缺省名称也要随界面语言切换。只允许一层键引用，用户输入的普通字符串永远按原值插入。 */
export const HostNotificationSummarySchema = z.strictObject({
  key: messageKey,
  params: z.record(messageKey, UserFacingMessageParamValueSchema.or(z.strictObject({ key: messageKey }))),
});
export type HostNotificationSummary = z.infer<typeof HostNotificationSummarySchema>;

export const HostNotificationAttrsSchema = z.strictObject({
  origin: TrimmedStringSchema,
  summary: HostNotificationSummarySchema,
});

export const ConversationHostNotificationPayloadSchema = z.strictObject({
  source: z.literal('host'),
  delivery: z.enum(['run_start', 'mid_run']),
  fence_kind: z.literal(HOST_NOTIFICATION_KIND),
  summary: HostNotificationSummarySchema,
  /** 这条提醒叫醒了一次没有用户消息的运行，和用户消息一样开启新一轮。 */
  opens_turn: z.literal(true).optional(),
  /** 只写在开启一轮的提醒上，含义与用户消息上的同名字段相同。 */
  agent_work: ConversationAgentWorkSchema.optional(),
  context_usage: ConversationContextUsageSchema.optional(),
});
export const ConversationHostNotificationMetadataSchema = ConversationHostNotificationPayloadSchema.extend({
  turn_id: NonEmptyStringSchema,
  run_id: NonEmptyStringSchema,
});
export type ConversationHostNotificationMetadata = z.infer<typeof ConversationHostNotificationMetadataSchema>;

/**
 * Host 在执行开始时把“这次运行由哪条提醒开启”写进事件 metadata，提醒本身、用量快照和结算都带同一个值。
 * 界面与历史投影只读这个绑定，不按消息位置猜测。Linnkit 的 `user_message_id` 只表示用户事实，不能借用。
 */
export const OPENING_NOTIFICATION_METADATA_KEY = 'opening_notification_id';

export function readOpeningNotificationId(event: {
  metadata?: Readonly<Record<string, unknown>>;
}): string | null {
  const id = event.metadata?.[OPENING_NOTIFICATION_METADATA_KEY];
  return typeof id === 'string' && id !== '' ? id : null;
}

/** 实时与历史共用展示边界，模型指令和发送方内部标记都不进入界面消息。 */
export function projectHostNotificationPayload(event: {
  id: string;
  metadata?: Readonly<Record<string, unknown>>;
  source: string;
  delivery: string;
  fence_kind: string;
  attrs?: unknown;
}) {
  const { summary } = HostNotificationAttrsSchema.parse(event.attrs);
  return ConversationHostNotificationPayloadSchema.parse({
    source: event.source, delivery: event.delivery, fence_kind: event.fence_kind, summary,
    ...(readOpeningNotificationId(event) === event.id ? { opens_turn: true } : {}),
  });
}
