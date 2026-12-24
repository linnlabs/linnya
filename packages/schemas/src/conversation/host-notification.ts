import { z } from 'zod';
import { NonEmptyStringSchema, TrimmedStringSchema } from '../scalar-schemas';
import { UserFacingMessageParamValueSchema } from '../user-facing-message';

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
});
export const ConversationHostNotificationMetadataSchema = ConversationHostNotificationPayloadSchema.extend({
  turn_id: NonEmptyStringSchema,
  run_id: NonEmptyStringSchema,
});
export type ConversationHostNotificationMetadata = z.infer<typeof ConversationHostNotificationMetadataSchema>;

/** 实时与历史共用展示边界，模型指令和发送方内部标记都不进入界面消息。 */
export function projectHostNotificationPayload(event: {
  source: string;
  delivery: string;
  fence_kind: string;
  attrs?: unknown;
}) {
  const { summary } = HostNotificationAttrsSchema.parse(event.attrs);
  return ConversationHostNotificationPayloadSchema.parse({
    source: event.source, delivery: event.delivery, fence_kind: event.fence_kind, summary,
  });
}
