import { z } from 'zod';

export const IMAGE_GENERATION_CAPABILITY_IDS = {
  OPENAI_COMPATIBLE: 'ai-sdk:openai-compatible-image-generation',
  OPENAI: 'ai-sdk:openai-image-generation',
  GOOGLE: 'ai-sdk:google-image-generation',
  XAI: 'ai-sdk:xai-image-generation',
} as const;

/**
 * 生图用 WxH 尺寸还是宽高比，是协议事实：AI SDK 把两者都统一成了参数名，但每家只接其中一个，
 * 另一个只进 warnings、不生效（例如 Gemini、xAI 忽略 size）。可选值同样按协议记一份，不按模型维护。
 */
export const IMAGE_GENERATION_ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'] as const;
/** gpt-image 系列在 Images API 上的固定尺寸；dall-e 不在正式目录里。 */
export const OPENAI_IMAGE_SIZES = ['1024x1024', '1536x1024', '1024x1536'] as const;

export const IMAGE_GENERATION_ROUTE_PROFILES = [
  {
    id: 'openai_compatible_image_generation',
    api_surface: 'openai_images_generations',
    capability_id: IMAGE_GENERATION_CAPABILITY_IDS.OPENAI_COMPATIBLE,
    auth_profiles: ['none', 'bearer'],
  },
  {
    id: 'openai_image_generation',
    api_surface: 'openai_images',
    capability_id: IMAGE_GENERATION_CAPABILITY_IDS.OPENAI,
    auth_profiles: ['bearer'],
  },
  {
    id: 'google_image_generation',
    api_surface: 'google_generative_ai',
    capability_id: IMAGE_GENERATION_CAPABILITY_IDS.GOOGLE,
    auth_profiles: ['api_key'],
  },
  {
    id: 'xai_image_generation',
    api_surface: 'xai_images',
    capability_id: IMAGE_GENERATION_CAPABILITY_IDS.XAI,
    auth_profiles: ['bearer'],
  },
] as const;

export type ImageGenerationRouteProfile = (typeof IMAGE_GENERATION_ROUTE_PROFILES)[number];
export type ImageGenerationRouteProfileId = ImageGenerationRouteProfile['id'];
/** 正式 Provider 用官方 package 的生图 route；通用兼容接口只属于自定义 API。 */
export type ProviderImageGenerationRouteProfileId = Exclude<
  ImageGenerationRouteProfileId,
  'openai_compatible_image_generation'
>;
export const ProviderImageGenerationRouteProfileIdSchema = z.enum([
  'openai_image_generation',
  'google_image_generation',
  'xai_image_generation',
]) satisfies z.ZodType<ProviderImageGenerationRouteProfileId>;

export function findImageGenerationRouteProfile(id: ImageGenerationRouteProfileId): ImageGenerationRouteProfile {
  const profile = IMAGE_GENERATION_ROUTE_PROFILES.find(item => item.id === id);
  if (!profile) throw new Error(`未知图片生成 route profile: ${id}`);
  return profile;
}

/** 正式 Provider 接入时写进 ModelConfig.image_generation 的协议默认约束。 */
export const IMAGE_GENERATION_ROUTE_PROFILE_CONSTRAINTS: Readonly<
  Record<
    ProviderImageGenerationRouteProfileId,
    { readonly allowed_sizes: readonly string[] } | { readonly allowed_aspect_ratios: readonly string[] }
  >
> = {
  openai_image_generation: { allowed_sizes: OPENAI_IMAGE_SIZES },
  google_image_generation: { allowed_aspect_ratios: IMAGE_GENERATION_ASPECT_RATIOS },
  xai_image_generation: { allowed_aspect_ratios: IMAGE_GENERATION_ASPECT_RATIOS },
};

const NonEmptyStringSchema = z.string().trim().min(1);
const RouteIdentityShape = {
  endpoint_id: NonEmptyStringSchema,
  endpoint_model_id: NonEmptyStringSchema,
  base_url: NonEmptyStringSchema.transform(value => value.replace(/\/+$/, '')),
};

/**
 * 图片 route 只描述 Provider 协议事实；尺寸列表和像素上下限属于模型产品约束。
 * 通用兼容接口必须要 `b64_json`，让结果以字节进入 Assets 发布门禁，禁止依赖临时上游 URL；
 * 正式 Provider package 自己固定返回字节，并按模型声明单次张数，route 不再重复这两项。
 */
const OpenAICompatibleImageGenerationRouteSchema = z.object({
  api_surface: z.literal('openai_images_generations'),
  capability_id: z.literal(IMAGE_GENERATION_CAPABILITY_IDS.OPENAI_COMPATIBLE),
  ...RouteIdentityShape,
  auth_profile: z.enum(['none', 'bearer']),
  response_format: z.literal('b64_json'),
  max_images_per_call: z.number().int().min(1).max(10),
}).strict();

const OpenAIImageGenerationRouteSchema = z.object({
  api_surface: z.literal('openai_images'),
  capability_id: z.literal(IMAGE_GENERATION_CAPABILITY_IDS.OPENAI),
  ...RouteIdentityShape,
  auth_profile: z.literal('bearer'),
}).strict();

const GoogleImageGenerationRouteSchema = z.object({
  api_surface: z.literal('google_generative_ai'),
  capability_id: z.literal(IMAGE_GENERATION_CAPABILITY_IDS.GOOGLE),
  ...RouteIdentityShape,
  auth_profile: z.literal('api_key'),
}).strict();

const XaiImageGenerationRouteSchema = z.object({
  api_surface: z.literal('xai_images'),
  capability_id: z.literal(IMAGE_GENERATION_CAPABILITY_IDS.XAI),
  ...RouteIdentityShape,
  auth_profile: z.literal('bearer'),
}).strict();

export const ModelImageGenerationRouteSchema = z.discriminatedUnion('capability_id', [
  OpenAICompatibleImageGenerationRouteSchema,
  OpenAIImageGenerationRouteSchema,
  GoogleImageGenerationRouteSchema,
  XaiImageGenerationRouteSchema,
]);

export type ModelImageGenerationRoute = z.infer<typeof ModelImageGenerationRouteSchema>;
export type OpenAICompatibleImageGenerationRoute = z.infer<typeof OpenAICompatibleImageGenerationRouteSchema>;

export function parseModelImageGenerationRoute(value: unknown): ModelImageGenerationRoute {
  return ModelImageGenerationRouteSchema.parse(value);
}

/** 由已准入的 route profile 构造 route；正式 Provider 接入只能经由这里，避免各处手拼字段。 */
export function buildModelImageGenerationRoute(input: {
  readonly profile_id: ProviderImageGenerationRouteProfileId;
  readonly endpoint_id: string;
  readonly endpoint_model_id: string;
  readonly base_url: string;
}): ModelImageGenerationRoute {
  const profile = findImageGenerationRouteProfile(input.profile_id);
  return ModelImageGenerationRouteSchema.parse({
    api_surface: profile.api_surface,
    capability_id: profile.capability_id,
    endpoint_id: input.endpoint_id,
    endpoint_model_id: input.endpoint_model_id,
    base_url: input.base_url,
    auth_profile: profile.auth_profiles[0],
  });
}
