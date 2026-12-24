import { z } from 'zod';
import { NonEmptyStringSchema } from './scalar-schemas';

/** 图片题注与来源的共享合同；解析器、Editor 和后台不能各自猜测图片语义。 */
export const MarkdownImageCaptionSchema = z
  .string()
  .max(200)
  .refine(value => !/[\r\n]/u.test(value), '图片题注必须是单行纯文本');

export const MarkdownImageAttrsSchema = z
  .object({
    id: NonEmptyStringSchema,
    blockType: z.literal('image').default('image'),
    src: NonEmptyStringSchema,
    alt: z.string().default(''),
    title: z.string().default(''),
    caption: MarkdownImageCaptionSchema.default(''),
    assetId: NonEmptyStringSchema.nullable().default(null),
    width: z.number().positive().nullable().default(null),
    height: z.number().positive().nullable().default(null),
    alignment: z.enum(['left', 'center', 'right']).default('center'),
    uploadedAt: z.number().nullable().default(null),
  })
  .strict();
export type MarkdownImageAttrs = z.infer<typeof MarkdownImageAttrsSchema>;

export class MarkdownImageInvalidError extends Error {
  readonly code = 'MARKDOWN_IMAGE_INVALID';
  constructor(message: string) {
    super(`[MARKDOWN_IMAGE_INVALID] ${message}`);
  }
}

export function markdownImageReference(id: string): string {
  return `linnya-image://${encodeURIComponent(id)}`;
}

export function readMarkdownImageReference(src: string): string | null {
  if (!src.startsWith('linnya-image://')) return null;
  try {
    const id = decodeURIComponent(src.slice('linnya-image://'.length));
    return id && markdownImageReference(id) === src ? id : null;
  } catch {
    return null;
  }
}

export interface MarkdownImageEvent {
  readonly block_type: string;
  readonly attrs?: unknown;
  readonly structured_content?: unknown;
}

function containsImageFragment(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsImageFragment);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([key, item]) => (key === 'type' && item === 'image') || containsImageFragment(item)
  );
}

const imageInput = z
  .object({
    src: NonEmptyStringSchema,
    caption: MarkdownImageCaptionSchema,
    title: z.string().default(''),
  })
  .strict();

/** 图片只允许独立块；拒绝混排，不能在文字转换中静默丢图。 */
export function admitMarkdownImageEvent(
  event: MarkdownImageEvent
): z.infer<typeof imageInput> | null {
  if (event.block_type !== 'ImageBlock') {
    if (containsImageFragment(event.structured_content) || containsImageFragment(event.attrs)) {
      throw new MarkdownImageInvalidError(
        '图片必须独占一个段落，不能放在标题、列表、表格或正文行内。'
      );
    }
    return null;
  }
  const parsed = imageInput.safeParse(event.attrs);
  if (!parsed.success) throw new MarkdownImageInvalidError(parsed.error.message);
  const { src } = parsed.data;
  if (!readMarkdownImageReference(src) && !src.startsWith('conversation:/')) {
    throw new MarkdownImageInvalidError(
      '图片来源必须是当前文档的 linnya-image 引用或当前会话的 conversation:/ 文件。'
    );
  }
  return parsed.data;
}

export function readPendingMarkdownImage(metadata: unknown): MarkdownImageAttrs | null {
  if (!metadata || typeof metadata !== 'object' || !('image' in metadata) || metadata.image == null)
    return null;
  return MarkdownImageAttrsSchema.parse(metadata.image);
}

/** Pending 自持完整来源。引用与快照必须相符，不能借接受修订注入另一个来源。 */
export function hydrateMarkdownImage(
  input: { readonly src: string; readonly caption: string },
  snapshot: MarkdownImageAttrs | null
): MarkdownImageAttrs {
  if (!snapshot || readMarkdownImageReference(input.src) !== snapshot.id) {
    throw new MarkdownImageInvalidError('图片引用不属于当前文档，或缺少已接纳的图片来源快照。');
  }
  if (/^(?:linnya-image:|conversation:)/u.test(snapshot.src)) {
    throw new MarkdownImageInvalidError('图片来源尚未物化为文档资产。');
  }
  return MarkdownImageAttrsSchema.parse({ ...snapshot, caption: input.caption });
}

/** 标签内的方括号、反斜杠与强调需要转义；目标始终为不泄露本机位置的引用。 */
export function serializeMarkdownImage(attrs: Record<string, unknown>): string {
  const src = typeof attrs.src === 'string' ? attrs.src : '';
  const target =
    src.startsWith('conversation:/') || readMarkdownImageReference(src)
      ? src
      : markdownImageReference(String(attrs.id));
  return serializeMarkdownImageWithTarget(attrs.caption ?? '', target.replace(/ /gu, '%20'));
}

/**
 * 按给定目标写图片。文档正文只能经 serializeMarkdownImage 写引用；
 * 复制给外部应用时目标是本机文件路径，尖括号包住，路径里的空格原样保留（CommonMark 允许）。
 */
export function serializeMarkdownImageWithTarget(captionValue: unknown, target: string): string {
  const caption = MarkdownImageCaptionSchema.parse(captionValue);
  const label = caption.replace(/[\\\[\]*_`!<>&]/gu, character =>
    character === '&'
      ? '&amp;'
      : character === '<'
        ? '&lt;'
        : character === '>'
          ? '&gt;'
          : `\\${character}`
  );
  return `![${label}](<${target}>)`;
}

/**
 * 复制给外部应用前，把编辑器里的图片地址换成本机文件路径。
 * 只解析界面本来就能显示的图片（文档媒体目录内的文件、被文档持有的受管资产）；
 * 找不到文件的返回 null，由调用方说明“没有写出”。
 */
export const MarkdownImageFilesRequestSchema = z
  .object({ sources: z.array(NonEmptyStringSchema.max(4096)).max(500) })
  .strict();
export type MarkdownImageFilesRequest = z.infer<typeof MarkdownImageFilesRequestSchema>;

export const MarkdownImageFilesSchema = z
  .object({
    files: z.array(z.object({ src: z.string(), path: NonEmptyStringSchema.nullable() }).strict()),
  })
  .strict();
export type MarkdownImageFiles = z.infer<typeof MarkdownImageFilesSchema>;
