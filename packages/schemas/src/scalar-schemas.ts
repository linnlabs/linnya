import * as z from 'zod';

/**
 * 各合同共用的标量校验。
 *
 * zod 每多一段链式调用就多留下一整个常驻实例，同样的写法散在各处重复几百次，每个进程要多占几 MB。
 * 新合同直接引用这里，需要更多限制时接着往后写，例如 `TrimmedStringSchema.max(200)`。
 */

/** 至少一个字符，空格也算内容。 */
export const NonEmptyStringSchema = z.string().min(1);
/** 先去掉首尾空白，再要求非空；解析结果是去掉空白后的文字。 */
export const TrimmedStringSchema = z.string().trim().min(1);
/** 原样保留首尾空白，但不能只有空白。 */
export const NonBlankStringSchema = z.string()
  .refine(value => value.trim().length > 0, 'String must contain non-whitespace content');

export const PositiveIntegerSchema = z.number().int().positive();
export const NonNegativeIntegerSchema = z.number().int().nonnegative();
