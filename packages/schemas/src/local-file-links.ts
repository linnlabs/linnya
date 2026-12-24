import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema } from './scalar-schemas';
import { HostFileLocatorSchema } from './file-locator';

// 只有隔离的 Preload 能构造 transfer。普通插件调用与通用 invoke 不转发这两个频道。
export const LOCAL_FILE_LINKS_CHANNEL = 'desktop:local-file-links';
export const LOCAL_FILE_LINKS_ADMISSION = 'plugins:local-file-links-admission';
export const LOCAL_FILE_LINK_LIMIT = 128;
export const LOCAL_FILE_AUTHORIZATION_LIMIT = 10_000;
export const LOCAL_FILE_LINK_BYTES = 4096;

export const LocalFileLinksAdmissionSchema = z.strictObject({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
});
export type LocalFileLinksAdmission = z.infer<typeof LocalFileLinksAdmissionSchema>;

export const LocalFileLinksDialogLocaleSchema = z.enum(['zh-CN', 'en-US']);
export type LocalFileLinksDialogLocale = z.infer<typeof LocalFileLinksDialogLocaleSchema>;

export const LocalFileLocatorSchema = HostFileLocatorSchema.refine(
  value => new TextEncoder().encode(value).byteLength <= LOCAL_FILE_LINK_BYTES,
);
const locators = z.array(LocalFileLocatorSchema).min(1).max(LOCAL_FILE_LINK_LIMIT).readonly();
export const LocalFilePickSchema = z.strictObject({
  kind: z.enum(['file', 'directory']),
  selection: z.enum(['single', 'multiple']),
});
// 确认和授权统计都不探测目标，可整列处理。实际访问文件的操作仍用小批次。
export const LocalFileAuthorizationQuerySchema = z.strictObject({
  locators: z.array(LocalFileLocatorSchema).min(1).max(LOCAL_FILE_AUTHORIZATION_LIMIT).readonly(),
});
export const LocalFileConfirmationSchema = LocalFileAuthorizationQuerySchema;
export const LocalFileQuerySchema = z.strictObject({
  locators,
  freshness: z.enum(['cached', 'refresh']).optional(),
});
export const LocalFileLinksRequestSchema = z.strictObject({
  // App Server 签发本次装配的标识，插件 ID 从准入结果取得。
  admission: z.uuid(),
  action: z.discriminatedUnion('operation', [
    z.strictObject({ operation: z.literal('pick'), input: LocalFilePickSchema }),
    z.strictObject({
      operation: z.literal('confirm'),
      input: LocalFileConfirmationSchema,
      locale: LocalFileLinksDialogLocaleSchema.optional(),
    }),
    z.strictObject({ operation: z.literal('authorizations'), input: LocalFileAuthorizationQuerySchema }),
    z.strictObject({ operation: z.literal('query'), input: LocalFileQuerySchema }),
    z.strictObject({ operation: z.literal('open'), locator: LocalFileLocatorSchema }),
    z.strictObject({ operation: z.literal('reveal'), locator: LocalFileLocatorSchema }),
    z.strictObject({
      operation: z.literal('transfer'),
      kind: z.enum(['drop', 'paste']),
      // null 保留没有磁盘路径的项的位置，不把后续项的索引前移。
      locators: z.array(LocalFileLocatorSchema.nullable()).min(1).max(LOCAL_FILE_LINK_LIMIT),
    }),
  ]),
});
export type LocalFileLinksRequest = z.infer<typeof LocalFileLinksRequestSchema>;

const authorization = z.enum(['bound', 'unbound', 'unauthorized']);
export type LocalFileAuthorization = z.infer<typeof authorization>;
const unavailable = z.union([
  z.strictObject({ state: z.enum(['missing', 'volume_disconnected', 'access_denied']) }),
  z.strictObject({
    state: z.literal('unreachable'),
    reason: z.enum(['timeout', 'io_error', 'needs_authorization', 'target_changed', 'volume_unknown',
      'path_not_allowed', 'unsupported_target', 'unsupported_platform']),
  }),
]);
const revealReason = z.enum(['executable', 'unsupported_open_type']);
export const LocalFileStatusSchema = z.union([
  z.strictObject({
    state: z.literal('ready'),
    kind: z.enum(['file', 'directory']),
    modifiedAtMs: z.number(),
    sizeBytes: NonNegativeIntegerSchema.nullable(),
    openMode: z.discriminatedUnion('state', [
      z.strictObject({ state: z.literal('direct') }),
      z.strictObject({ state: z.literal('reveal_only'), reason: revealReason }),
    ]),
  }),
  unavailable,
]);
export type LocalFileStatus = z.infer<typeof LocalFileStatusSchema>;

const rejection = z.strictObject({
  index: NonNegativeIntegerSchema.lt(LOCAL_FILE_AUTHORIZATION_LIMIT),
  reason: z.enum(['no_disk_path', 'path_not_allowed', 'unsupported_target', 'unsupported_platform',
    'needs_confirmation', 'unreachable', 'missing', 'volume_disconnected', 'access_denied']),
  candidate: LocalFileLocatorSchema.optional(),
});
export type LocalFileRejection = z.infer<typeof rejection>;
const acquisition = z.union([
  z.strictObject({ state: z.enum(['canceled', 'no_disk_items']) }),
  z.strictObject({
    state: z.literal('processed'),
    accepted: z.array(LocalFileLocatorSchema).max(LOCAL_FILE_AUTHORIZATION_LIMIT),
    rejected: z.array(rejection).max(LOCAL_FILE_AUTHORIZATION_LIMIT),
  }),
]);
const dispatched = z.strictObject({ state: z.literal('dispatched') });
const inaccessible = z.strictObject({ state: z.literal('unavailable'), status: unavailable });
const failure = z.strictObject({
  ok: z.literal(false),
  reason: z.enum(['unavailable', 'permission_denied', 'user_interface_required',
    'invalid_request', 'limit_exceeded', 'busy', 'failed']),
});
export type LocalFileFailure = z.infer<typeof failure>;
function reply<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion('ok', [failure, z.strictObject({ ok: z.literal(true), value })]);
}

export const LocalFileAcquireReplySchema = reply(acquisition);
export const LocalFileAuthorizationReplySchema = reply(z.array(authorization).max(LOCAL_FILE_AUTHORIZATION_LIMIT));
export const LocalFileQueryReplySchema = reply(z.array(LocalFileStatusSchema).max(LOCAL_FILE_LINK_LIMIT));
export const LocalFileOpenReplySchema = reply(z.union([
  dispatched,
  inaccessible,
  z.strictObject({
    state: z.literal('reveal_only'),
    reason: z.enum([...revealReason.options, 'no_default_app']),
  }),
  z.strictObject({ state: z.literal('failed'), reason: z.literal('os_open_failed') }),
]));
export const LocalFileRevealReplySchema = reply(z.union([
  dispatched,
  inaccessible,
  z.strictObject({ state: z.literal('failed'), reason: z.literal('os_reveal_failed') }),
]));

export type LocalFilePick = z.infer<typeof LocalFilePickSchema>;
export type LocalFileConfirmation = z.infer<typeof LocalFileConfirmationSchema>;
export type LocalFileAuthorizationQuery = z.infer<typeof LocalFileAuthorizationQuerySchema>;
export type LocalFileAuthorizationReply = z.infer<typeof LocalFileAuthorizationReplySchema>;
export type LocalFileQuery = z.infer<typeof LocalFileQuerySchema>;
export type LocalFileAcquireReply = z.infer<typeof LocalFileAcquireReplySchema>;
export type LocalFileQueryReply = z.infer<typeof LocalFileQueryReplySchema>;
export type LocalFileOpenReply = z.infer<typeof LocalFileOpenReplySchema>;
export type LocalFileRevealReply = z.infer<typeof LocalFileRevealReplySchema>;
