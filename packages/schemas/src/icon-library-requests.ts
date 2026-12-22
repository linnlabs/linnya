import * as z from 'zod';
import {
  IconLibraryItemSchema,
  IconLibraryMediaTypeSchema,
  IconLibraryNameSchema,
} from './icon-library';

/**
 * 界面读写用户图标库的请求与结果。内容按编号返回 data URL，界面按编号缓存；
 * 业务失败沿用 icon-library domain 的判别联合。
 */

export const ICON_LIBRARY_LIST_CHANNEL = 'icon-library:list' as const;
export const ICON_LIBRARY_READ_CHANNEL = 'icon-library:read' as const;
export const ICON_LIBRARY_IMPORT_CHANNEL = 'icon-library:import' as const;
export const ICON_LIBRARY_RENAME_CHANNEL = 'icon-library:rename' as const;
export const ICON_LIBRARY_REMOVE_CHANNEL = 'icon-library:remove' as const;

/** 图标库变化后的失效通知，不带内容。 */
export const ICON_LIBRARY_CHANGED_CHANNEL = 'icon-library:changed' as const;

const IdSchema = z.string().trim().min(1);
const BytesSchema = z.instanceof(Uint8Array);

export const IconLibraryListRequestSchema = z.strictObject({}).strict();
export const IconLibraryListResultSchema = z.strictObject({
  items: z.array(IconLibraryItemSchema),
}).strict();

export const IconLibraryReadRequestSchema = z.strictObject({
  ids: z.array(IdSchema).min(1).max(50),
}).strict();

export const IconLibraryReadItemSchema = z.strictObject({
  id: IdSchema,
  media_type: IconLibraryMediaTypeSchema,
  tintable: z.boolean(),
  data_url: z.string().regex(/^data:image\/(?:svg\+xml|png);base64,/u),
}).strict();

export const IconLibraryReadResultSchema = z.strictObject({
  items: z.array(IconLibraryReadItemSchema),
  missing: z.array(IdSchema),
}).strict();

const failures = [
  z.strictObject({ status: z.literal('failed'), code: z.literal('unsupported_format') }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('too_large'), limitBytes: z.number().int().positive() }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('too_many_pixels'), limitPixels: z.number().int().positive() }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('unreadable') }).strict(),
  z.strictObject({ status: z.literal('failed'), code: z.literal('not_found') }).strict(),
] as const;

export const IconLibraryItemResultSchema = z.union([
  z.strictObject({ status: z.literal('ok'), item: IconLibraryItemSchema }).strict(),
  z.discriminatedUnion('code', failures),
]);

export const IconLibraryImportRequestSchema = z.strictObject({
  name: IconLibraryNameSchema,
  bytes: BytesSchema,
}).strict();

export const IconLibraryRenameRequestSchema = z.strictObject({
  id: IdSchema,
  name: IconLibraryNameSchema,
}).strict();

export const IconLibraryRemoveRequestSchema = z.strictObject({
  id: IdSchema,
}).strict();

export type IconLibraryReadItem = z.infer<typeof IconLibraryReadItemSchema>;
export type IconLibraryReadResult = z.infer<typeof IconLibraryReadResultSchema>;
export type IconLibraryItemResult = z.infer<typeof IconLibraryItemResultSchema>;

export type IconLibraryReadRequest = z.infer<typeof IconLibraryReadRequestSchema>;
export type IconLibraryImportRequest = z.infer<typeof IconLibraryImportRequestSchema>;
export type IconLibraryRenameRequest = z.infer<typeof IconLibraryRenameRequestSchema>;
export type IconLibraryRemoveRequest = z.infer<typeof IconLibraryRemoveRequestSchema>;
