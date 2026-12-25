import { z } from 'zod';
import { NonEmptyStringSchema, PositiveIntegerSchema } from '../scalar-schemas';

const modelId = NonEmptyStringSchema;
const imageMediaType = z.enum(['image/jpeg', 'image/png', 'image/webp']);
const bytes = z.instanceof(Uint8Array);

/** 用途是用量表的分组键。限定字符与长度，避免把正文、路径或界面文案记进去。 */
export const ModelCallPurposeSchema = z.string().regex(/^[a-z0-9_.]{1,80}$/);
/** 用户机器上可能仍装着合同增加用途之前打包的插件，它们不带这个字段，请求照常执行。 */
export const UNSPECIFIED_MODEL_CALL_PURPOSE = 'unspecified';
const purpose = ModelCallPurposeSchema.default(UNSPECIFIED_MODEL_CALL_PURPOSE);

/** 受管 Worker 到 Host 的实际推理请求；不接受 provider、endpoint 或凭据字段。 */
export const PluginWorkerEmbeddingInputSchema = z.object({
  modelId,
  purpose,
  values: z.array(z.string()),
  expectedSpaceId: NonEmptyStringSchema.optional(),
  maxParallelCalls: PositiveIntegerSchema.optional(),
}).strict();

export const PluginWorkerTextInputSchema = z.object({
  modelId,
  purpose,
  messages: z.array(z.discriminatedUnion('role', [
    z.object({ role: z.literal('system'), content: z.string() }).strict(),
    z.object({ role: z.literal('user'), content: z.array(z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string() }).strict(),
      z.object({ type: z.literal('image'), mediaType: imageMediaType, bytes }).strict(),
    ])) }).strict(),
  ])),
  temperature: z.number().optional(),
  topP: z.number().optional(),
  maxOutputTokens: PositiveIntegerSchema.optional(),
  reasoningEffort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
}).strict();

export const PluginWorkerOcrProfileInputSchema = z.object({ modelId }).strict();
export const PluginWorkerOcrInputSchema = z.object({
  modelId,
  purpose,
  input: z.discriminatedUnion('kind', [
    // Host 必须验证文件属于当前任务；wire 字符串本身不是读取授权。
    z.object({ kind: z.literal('pdf_path'), path: NonEmptyStringSchema }).strict(),
    z.object({ kind: z.literal('image_base64'), base64: z.string(),
      mimeType: z.enum(['image/jpeg', 'image/png']), pageNumber: PositiveIntegerSchema }).strict(),
  ]),
  options: z.object({ optionalPayload: z.record(z.string(), z.unknown()).optional() }).strict().optional(),
}).strict();

export const PluginWorkerEmbeddingResultSchema = z.object({
  vectors: z.array(z.array(z.number())),
  spaceId: NonEmptyStringSchema,
  usage: z.object({ inputTokens: z.number().optional(), raw: z.array(z.unknown()) }).optional(),
});
export const PluginWorkerTextResultSchema = z.object({
  text: z.string(), reasoning: z.string(), finishReason: z.enum(['stop', 'length', 'content_filter']),
});
export const PluginWorkerOcrProfileSchema = z.object({
  modelId, displayName: z.string(), mode: z.enum(['document_upload', 'page_image']),
  supportsAbortSignal: z.boolean(), attemptTimeoutMs: z.number(), maxInputPages: z.number().optional(),
}).optional();
export const PluginWorkerOcrResultSchema = z.object({
  pages: z.array(z.object({ pageNumber: z.number(), markdown: z.string(),
    images: z.record(z.string(), z.string()).optional(), outputImages: z.record(z.string(), z.string()).optional() })),
  totalPages: z.number().optional(),
});
export const PluginWorkerOcrProgressSchema = z.object({
  state: z.enum(['submitted', 'pending', 'running', 'done']), totalPages: z.number().optional(),
  processedPages: z.number().optional(), message: z.string().optional(),
});
export const PluginWorkerInferenceFailureSchema = z.object({
  name: z.string(), message: z.string(),
  kind: z.enum(['aborted', 'transport', 'provider', 'protocol']).optional(),
  code: z.string().optional(), retryable: z.boolean().optional(), statusCode: z.number().optional(),
});
