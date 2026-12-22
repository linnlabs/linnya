import * as z from 'zod';

export const ICON_LIBRARY_NAME_MAX_LENGTH = 40;

export const IconLibraryNameSchema = z
  .string()
  .trim()
  .min(1, { error: '图标名称不能为空' })
  .max(ICON_LIBRARY_NAME_MAX_LENGTH, { error: `图标名称最多 ${ICON_LIBRARY_NAME_MAX_LENGTH} 个字符` })
  .refine(value => !/\p{Cc}/u.test(value), { error: '图标名称不能包含换行或控制字符' });

export const IconLibraryMediaTypeSchema = z.enum(['image/svg+xml', 'image/png']);
export type IconLibraryMediaType = z.infer<typeof IconLibraryMediaTypeSchema>;

const EpochMsSchema = z.number().int().nonnegative();

/**
 * 图标库条目只记元数据；图形内容由领域单独读取，不进入这个对象。
 * `removedAt` 非空表示已从图标库移除，内容仍保留供已经引用它的 Agent 显示。
 */
export const IconLibraryItemSchema = z.strictObject({
  id: z.string().trim().min(1),
  name: IconLibraryNameSchema,
  mediaType: IconLibraryMediaTypeSchema,
  tintable: z.boolean(),
  createdAt: EpochMsSchema,
  removedAt: EpochMsSchema.nullable(),
});
export type IconLibraryItem = z.infer<typeof IconLibraryItemSchema>;
