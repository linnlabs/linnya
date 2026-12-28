import { NonNegativeIntegerSchema, PositiveIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { z } from 'zod';
export * from './inbox-automation';

export const INBOX_OVERVIEW = 'inbox:overview';
export const INBOX_LIST = 'inbox:list';
export const INBOX_UPDATE = 'inbox:update';
export const INBOX_CONFIGURE = 'inbox:configure';
export const INBOX_REGISTRATION_CHANGED = 'inbox:registration-changed';
export const INBOX_CHANGED = 'inbox:changed';
export const INBOX_NOTIFY = 'inbox:notify';

const id = TrimmedStringSchema.max(256);
const time = NonNegativeIntegerSchema;
const direction = z.enum(['incoming', 'outgoing']);
const original = z.url({ protocol: /^https?$/ }).max(2048).refine(raw => {
  const link = new URL(raw);
  return !link.username && !link.password;
});
const identity = { source: id, account: id, external_id: TrimmedStringSchema.max(512) };
const details = { title: TrimmedStringSchema.max(512), sender: id, summary: TrimmedStringSchema.max(4096), url: original };

export const InboxEntrySchema = z.strictObject({
  ...identity, title: details.title, sender: details.sender.optional(), summary: details.summary.optional(),
  url: original.optional(), direction: direction.default('incoming'), occurred_at: time.optional(),
  notify: z.boolean().default(false),
});
export type InboxEntry = z.infer<typeof InboxEntrySchema>;

// 单条格式错误不应阻止同批其他邮件落库。外层只约束批次规模。
export const InboxReceiveSchema = z.strictObject({ entries: z.array(z.unknown()).min(1).max(100) });
export const InboxReceiptSchema = z.strictObject({ results: z.array(z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['created', 'duplicate']), id }),
  z.strictObject({ status: z.literal('rejected'), field: z.string() }),
])) });
export type InboxReceipt = z.infer<typeof InboxReceiptSchema>;
export const InboxSettingsSchema = z.strictObject({ muted: z.boolean(), conversation_id: id.nullable() });
export type InboxSettings = z.infer<typeof InboxSettingsSchema>;
export const InboxItemSchema = z.strictObject({
  id, project_id: id, ...identity, direction, title: details.title, sender: id.nullable(),
  summary: details.summary.nullable(), url: original.nullable(), occurred_at: time, received_at: time,
  read_at: time.nullable(), handled_at: time.nullable(), conversation_id: id.nullable(),
  delivery: z.enum(['none', 'pending', 'delivered']),
});
export type InboxItem = z.infer<typeof InboxItemSchema>;
export const InboxPageSchema = z.strictObject({
  items: z.array(InboxItemSchema), pending_count: time, unread_count: time,
  next_cursor: id.nullable(), settings: InboxSettingsSchema,
});
export type InboxPage = z.infer<typeof InboxPageSchema>;
export const InboxListRequestSchema = z.strictObject({
  project_id: id, item_id: id.optional(), limit: z.number().int().min(1).max(100).optional(),
  cursor: id.optional(), status: z.enum(['all','pending','handled']).optional(),
});
export type InboxListRequest = z.infer<typeof InboxListRequestSchema>;
// 跨项目只读投影只供桌面总览。项目命令仍强制携带项目身份，不能用省略项目的方式扩大查询范围。
export const InboxOverviewRequestSchema = InboxListRequestSchema.omit({ item_id: true }).partial({ project_id: true }).extend({
  cursor: TrimmedStringSchema.max(384).optional(),
  order: z.enum(['oldest', 'newest']).optional(),
});
export type InboxOverviewRequest = z.infer<typeof InboxOverviewRequestSchema>;
const overviewItem = InboxItemSchema.pick({
  id: true, project_id: true, source: true, sender: true, title: true, summary: true, direction: true,
  received_at: true, read_at: true, handled_at: true,
});
export type InboxOverviewItem = z.infer<typeof overviewItem>;
export const InboxOverviewPageSchema = z.strictObject({
  items: z.array(overviewItem), next_cursor: id.nullable(),
});
export type InboxOverviewPage = z.infer<typeof InboxOverviewPageSchema>;

export const InboxUpdateRequestSchema = z.strictObject({
  project_id: id, item_id: id, action: z.enum(['read','handle','reopen','deliver']), conversation_id: id.optional(),
}).refine(value => (value.action === 'deliver') === (value.conversation_id !== undefined));
export type InboxUpdateRequest = z.infer<typeof InboxUpdateRequestSchema>;
export const InboxConfigureRequestSchema = z.strictObject({
  project_id: id, muted: z.boolean().optional(), conversation_id: id.nullable().optional(),
}).refine(value => value.muted !== undefined || value.conversation_id !== undefined);
export type InboxConfigureRequest = z.infer<typeof InboxConfigureRequestSchema>;
export const InboxNoticeSchema = z.strictObject({ project_id: id, item_id: id.nullable(), count: PositiveIntegerSchema });
export type InboxNotice = z.infer<typeof InboxNoticeSchema>;
export const InboxSignalSchema = z.strictObject({ project_id: id, registration: z.literal(true).optional(), notice: InboxNoticeSchema.optional() });
export type InboxSignal = z.infer<typeof InboxSignalSchema>;
