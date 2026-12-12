import type { ZodType } from 'zod';
import { DocumentOcrRouteSchema } from '@app/schemas/document-ocr';
import {
  ModelEmbeddingRouteSchema,
  ModelImageGenerationRouteSchema,
  ModelInferenceRouteSchema,
  ModelRerankingRouteSchema,
} from '@app/schemas/model-inference';
import { TranscriptionRouteSchema } from '@app/schemas/transcription';
import { ModelAdmissionError } from '../../../definitions/modelAdmissionError';

const routeFields = {
  chat: 'inference_route',
  embedding: 'embedding_route',
  rerank: 'reranking_route',
  image_generation: 'image_generation_route',
  document_ocr: 'document_ocr_route',
  audio_transcription: 'transcription_route',
} as const;

function invalidRoute(message: string): never {
  throw new ModelAdmissionError('invalid_route', `[ModelConfigProcessor] ${message}`);
}

function readModelCapabilityRoute<Route extends { endpoint_model_id: string }>(
  value: unknown,
  modelName: string,
  enabled: boolean,
  capability: keyof typeof routeFields,
  schema: ZodType<Route>
): Route | undefined {
  const field = routeFields[capability];
  if (value === undefined || value === null) {
    if (enabled) invalidRoute(`${capability} 模型必须声明 ${field}。`);
    return undefined;
  }

  // 停用原因会展示给用户。OCR 和转写先判断能力，生图先报告格式错误；
  // 对话、向量和重排允许读取未声明能力的已有路由。
  if (!enabled && (capability === 'document_ocr' || capability === 'audio_transcription')) {
    invalidRoute(`只有声明 ${capability} capability 的模型才能配置 ${field}。`);
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.length ? `${field}.${issue.path.join('.')}` : field;
    invalidRoute(`${path} 无效：${issue?.message ?? '未知错误'}。`);
  }
  if (!enabled && capability === 'image_generation') {
    invalidRoute('非 image_generation 模型不能声明 image_generation_route。');
  }
  if (result.data.endpoint_model_id !== modelName) {
    const detail = capability === 'chat' ? `: ${result.data.endpoint_model_id} !== ${modelName}` : '。';
    invalidRoute(`${field}.endpoint_model_id 必须与 model_name 一致${detail}`);
  }
  return result.data;
}

export function readModelInferenceRoute(
  value: unknown,
  source: { readonly modelName: string; readonly hasChatCapability: boolean }
) {
  return readModelCapabilityRoute(value, source.modelName, source.hasChatCapability, 'chat', ModelInferenceRouteSchema);
}

export function readModelEmbeddingRoute(
  value: unknown,
  source: { modelName: string; hasEmbeddingCapability: boolean }
) {
  return readModelCapabilityRoute(value, source.modelName, source.hasEmbeddingCapability, 'embedding', ModelEmbeddingRouteSchema);
}

export function readModelRerankingRoute(
  value: unknown,
  source: { modelName: string; hasRerankCapability: boolean }
) {
  return readModelCapabilityRoute(value, source.modelName, source.hasRerankCapability, 'rerank', ModelRerankingRouteSchema);
}

export function readModelImageGenerationRoute(
  value: unknown,
  source: { modelName: string; hasImageGenerationCapability: boolean }
) {
  return readModelCapabilityRoute(value, source.modelName, source.hasImageGenerationCapability, 'image_generation', ModelImageGenerationRouteSchema);
}

export function readDocumentOcrRoute(
  value: unknown,
  source: { modelName: string; hasDocumentOcrCapability: boolean }
) {
  return readModelCapabilityRoute(value, source.modelName, source.hasDocumentOcrCapability, 'document_ocr', DocumentOcrRouteSchema);
}

export function readTranscriptionRoute(
  value: unknown,
  source: { modelName: string; hasAudioTranscriptionCapability: boolean }
) {
  return readModelCapabilityRoute(value, source.modelName, source.hasAudioTranscriptionCapability, 'audio_transcription', TranscriptionRouteSchema);
}
