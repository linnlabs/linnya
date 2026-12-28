import { NonEmptyStringSchema, NonNegativeIntegerSchema } from './scalar-schemas';
import { z } from 'zod';

import { ConversationExternalSenderSchema } from './conversation/external-sender';

/**
 * Main 把 `ConversationAttentionNotification` 转给 Renderer，第二个参数 `open`：
 * false 是窗口在前台（但用户在看别处）时的应用内提示；true 是用户点了系统通知，要打开对应的对话。
 */
export const CONVERSATION_ATTENTION_NOTIFY_CHANNEL = 'conversation-attention:notify' as const;

/** 读取与更新“需要你处理时发送通知”开关（控制对话等待和决策卡，不影响定时任务自己的通知）。 */
export const CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL = 'conversation-attention:settings-get' as const;
export const CONVERSATION_ATTENTION_SETTINGS_SET_CHANNEL = 'conversation-attention:settings-set' as const;

/** Renderer 向后台如实上报当前窗口焦点与用户实际可见的对话，用于判断是否抑制通知。 */
export const CONVERSATION_ATTENTION_VISIBILITY_REPORT_CHANNEL = 'conversation-attention:visibility-report' as const;

export const ConversationAttentionKindSchema = z.enum([
  'awaiting_approval',
  'awaiting_answer',
  'pending_decision',
]);
export type ConversationAttentionKind = z.infer<typeof ConversationAttentionKindSchema>;

/**
 * 触发本次通知的运行来源：本人、外部入口、被派、定时。
 * 只有外部入口带自报发件人；其余来源不虚构发件人。
 */
export const ConversationAttentionSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }).strict(),
  z.object({
    kind: z.literal('external'),
    /** 谁发起的这次运行；名称是调用方自报的，只用于显示。 */
    sender: ConversationExternalSenderSchema,
  }).strict(),
  z.object({ kind: z.literal('delegated') }).strict(),
  z.object({ kind: z.literal('scheduled') }).strict(),
]);
export type ConversationAttentionSource = z.infer<typeof ConversationAttentionSourceSchema>;

/** 本次停下新触发的各类待处理事项数；同一次停下有多件事时合并成一条通知。 */
export const ConversationAttentionCountsSchema = z.object({
  approval: NonNegativeIntegerSchema,
  answer: NonNegativeIntegerSchema,
  decision: NonNegativeIntegerSchema,
}).strict().refine(
  counts => counts.approval + counts.answer + counts.decision > 0,
  'At least one waiting attention item is required',
);
export type ConversationAttentionCounts = z.infer<typeof ConversationAttentionCountsSchema>;

/**
 * 对话停下来等用户处理（等批准命令、等回答提问或有归用户处理的待答决策卡）时的通知。
 * 不携带命令原文或完整材料，只携带展示和定位所需的安全摘要与身份。
 */
export const ConversationAttentionNotificationSchema = z.object({
  /** 本次通知的主要类别；合并多类事项时按待批准 > 待回答 > 待决策取主类别。 */
  kind: ConversationAttentionKindSchema,
  counts: ConversationAttentionCountsSchema,
  conversation_id: NonEmptyStringSchema,
  project_id: NonEmptyStringSchema.nullable(),
  project_name: NonEmptyStringSchema.nullable(),
  conversation_title: z.string().nullable(),
  /** 含待处理决策卡时带上卡片编号，点击通知打开对话后由决策卡界面定位；提问和审批为 null。 */
  decision_card_id: NonEmptyStringSchema.nullable(),
  /** 含待处理决策卡时带上主卡标题，用于一句话说明什么事在等；不含命令原文。 */
  decision_title: NonEmptyStringSchema.nullable(),
  source: ConversationAttentionSourceSchema,
}).strict();
export type ConversationAttentionNotification = z.infer<typeof ConversationAttentionNotificationSchema>;

export const CONVERSATION_ATTENTION_ENABLED_DEFAULT = true;

export const ConversationAttentionSettingsSchema = z.object({
  enabled: z.boolean(),
}).strict();
export type ConversationAttentionSettings = z.infer<typeof ConversationAttentionSettingsSchema>;

export const ConversationAttentionSettingsSetRequestSchema = z.object({
  enabled: z.boolean(),
}).strict();
export type ConversationAttentionSettingsSetRequest = z.infer<typeof ConversationAttentionSettingsSetRequestSchema>;

export const ConversationAttentionVisibilityReportSchema = z.object({
  window_focused: z.boolean(),
  visible_conversation_id: NonEmptyStringSchema.nullable(),
}).strict();
export type ConversationAttentionVisibilityReport = z.infer<typeof ConversationAttentionVisibilityReportSchema>;
