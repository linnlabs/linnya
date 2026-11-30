import { z } from 'zod';
import { ConversationFileLocatorSchema } from '../file-locator';

const NonEmptyStringSchema = z.string()
  .refine(value => value.trim().length > 0, 'String must contain non-whitespace content');

/** generate_image 跨执行层与 Renderer 共享的稳定业务错误码。 */
export const IMAGE_GENERATION_TOOL_ERROR_CODES = Object.freeze({
  modelNotConfigured: 'image_generation.model_not_configured',
});

/**
 * 单次生图最多带几张参考图。这是产品约束：各家上限不同（Gemini 14、gpt-image 16），
 * Agent 一次给 4 张已够用，也不让请求体过大；工具 schema 与 image-generation domain 的请求校验共用这一处。
 */
export const IMAGE_GENERATION_MAX_REFERENCE_IMAGES = 4;

export const ImageGenerationArgsSchema = z.object({
  prompt: NonEmptyStringSchema,
  /**
   * `2K/4K` 与 `WxH` 都是正式 provider 尺寸；具体枚举由当前模型配置约束。
   * 只接宽高比的模型不暴露它，所以这里不给默认值，缺省由工具按模型补。
   */
  size: z.string().trim().min(1).optional(),
  /** 形如 `16:9`；只有只接宽高比的模型（Gemini、xAI）才出现在工具 schema 里。 */
  aspect_ratio: z.string().trim().min(1).optional(),
  /** 对话工作目录里的参考图 locator；只有模型声明支持参考图时才出现在工具 schema 里。 */
  images: z.array(NonEmptyStringSchema).min(1).max(IMAGE_GENERATION_MAX_REFERENCE_IMAGES).optional(),
  n: z.number().int().min(1).max(4).default(1),
}).strict().refine(
  args => args.size === undefined || args.aspect_ratio === undefined,
  { message: 'size 与 aspect_ratio 只能给一个', path: ['aspect_ratio'] },
);

/** 流式工具名刚确定、完整参数尚未到达时的唯一合法占位参数。 */
export const ImageGenerationPlaceholderArgsSchema = z.object({}).strict();

export const ImageGenerationMediaSchema = z.object({
  path: NonEmptyStringSchema,
  media_type: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
}).strict();

const ImageGenerationModelInputSchema = z.object({
  attachments: z.array(z.object({
    id: NonEmptyStringSchema,
    uri: NonEmptyStringSchema,
  }).strict()).min(1),
}).strict();

function requireUniqueImageGenerationIdentities(result: {
  readonly data: string | readonly string[];
  readonly media?: readonly z.infer<typeof ImageGenerationMediaSchema>[];
}, context: z.RefinementCtx): void {
  const paths = typeof result.data === 'string' ? [result.data] : result.data;
  const pathSet = new Set<string>();
  for (const path of paths) {
    if (pathSet.has(path)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['data'],
        message: `Image generation result contains duplicate image identity: ${path}`,
      });
    }
    pathSet.add(path);
  }

  const mediaPaths = new Set<string>();
  for (const [index, media] of (result.media ?? []).entries()) {
    if (mediaPaths.has(media.path)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['media', index, 'path'],
        message: `Image generation result contains duplicate media identity: ${media.path}`,
      });
    }
    mediaPaths.add(media.path);
  }
}

export const ImageGenerationResultSchema = z.object({
  data: z.union([
    ConversationFileLocatorSchema,
    z.array(ConversationFileLocatorSchema).min(1),
  ]),
  media: z.array(ImageGenerationMediaSchema).optional(),
  modelInput: ImageGenerationModelInputSchema.optional(),
  observation: NonEmptyStringSchema,
}).strict().superRefine(requireUniqueImageGenerationIdentities);

/** locator 上线前的图片生成事件，仅供 Renderer 历史回放。 */
export const HistoricalImageGenerationResultSchema = z.object({
  data: z.union([
    NonEmptyStringSchema,
    z.array(NonEmptyStringSchema).min(1),
  ]),
  media: z.array(ImageGenerationMediaSchema).optional(),
  observation: NonEmptyStringSchema,
}).strict().superRefine(requireUniqueImageGenerationIdentities);

export type ImageGenerationArgs = z.infer<typeof ImageGenerationArgsSchema>;
export type ImageGenerationMedia = z.infer<typeof ImageGenerationMediaSchema>;
export type ImageGenerationResult = z.infer<typeof ImageGenerationResultSchema>;
