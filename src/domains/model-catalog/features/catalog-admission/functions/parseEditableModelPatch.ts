import {
  findLanguageInferenceRouteProfileForRoute,
  type ModelInferenceRoute,
} from '@app/schemas/model-inference';
import type { ModelConfig } from '../../../definitions/modelCatalog';
import { normalizeModelCapabilities } from './normalizeModelCapabilities';
import {
  readModelInferenceRoute,
  readModelEmbeddingRoute,
  readModelRerankingRoute,
  readModelImageGenerationRoute,
  readDocumentOcrRoute,
  readTranscriptionRoute,
} from './readModelCapabilityRoute';
import { isRecord } from '@linnya/foundation';

type EditableModelPatch = Pick<
  ModelConfig,
  | 'display_name'
  | 'model_name'
  | 'capabilities'
  | 'inference_route'
  | 'embedding_route'
  | 'reranking_route'
  | 'image_generation_route'
  | 'document_ocr_route'
  | 'transcription_route'
>;

export type ParseEditableModelPatchResult =
  | { readonly success: true; readonly patch: Partial<EditableModelPatch> }
  | { readonly success: false; readonly reason: string };

/** 用户编辑只可保留原身份的 opt-in 事实；新的角色许可由可信注册/刷新用例接纳。 */
function projectEditedLanguageRoute(
  route: ModelInferenceRoute,
  existingModel: Readonly<ModelConfig> | undefined,
  capabilities: readonly string[] | undefined
): ModelInferenceRoute {
  const profile = findLanguageInferenceRouteProfileForRoute(route);
  if (profile.image_input_support.tool_result_image !== 'opt_in') return route;
  const previous = existingModel?.inference_route;
  const retainsAdmission = previous !== undefined &&
    previous.input_support.tool_result_image &&
    existingModel?.model_name === route.endpoint_model_id &&
    (['api_surface', 'capability_id', 'endpoint_id', 'endpoint_model_id', 'base_url', 'auth_profile'] as const)
      .every(field => previous[field] === route[field]);
  if (route.input_support.tool_result_image && !retainsAdmission) {
    throw new Error('用户编辑不能新增工具图片许可；模型或连接身份变化后须由 Provider 重新接纳。');
  }
  return {
    ...route,
    input_support: {
      ...route.input_support,
      // 详情表单只拥有整体视觉开关；容量/名称展示编辑不能擦除同身份的已验收角色。
      tool_result_image: retainsAdmission && capabilities?.includes('image_input') === true,
    },
  };
}

export function parseEditableModelPatch(
  value: unknown,
  existingModel?: Readonly<ModelConfig>
): ParseEditableModelPatchResult {
  if (!isRecord(value)) {
    return { success: false, reason: '更新内容必须是对象' };
  }

  const patch: Partial<EditableModelPatch> = {};
  for (const key of ['display_name', 'model_name'] as const) {
    if (!(key in value)) continue;
    const field = value[key];
    if (typeof field !== 'string') {
      return { success: false, reason: `${key} 必须是字符串` };
    }
    patch[key] = field;
  }

  if ('capabilities' in value) {
    const capabilities = normalizeModelCapabilities(value['capabilities']);
    if (!capabilities) {
      return { success: false, reason: 'capabilities 必须是非空字符串数组' };
    }
    patch.capabilities = capabilities;
  }

  // 按目录准入顺序处理，只校验本次显式提交的路由。首个错误就是返回给编辑表单的原因。
  const fields = [
    'inference_route',
    'embedding_route',
    'reranking_route',
    'image_generation_route',
    'document_ocr_route',
    'transcription_route',
  ] as const;
  const submitted = fields.filter(field => field in value);
  for (const field of submitted) {
    const modelName = value.model_name;
    if (typeof modelName !== 'string') {
      return { success: false, reason: `更新 ${field} 时必须同时提交 model_name` };
    }
    try {
      switch (field) {
        case 'inference_route': {
          const route = readModelInferenceRoute(value[field], { modelName, hasChatCapability: true });
          patch[field] = route && projectEditedLanguageRoute(
            route, existingModel, patch.capabilities ?? existingModel?.capabilities
          );
          break;
        }
        case 'embedding_route':
          patch[field] = readModelEmbeddingRoute(value[field], { modelName, hasEmbeddingCapability: true });
          break;
        case 'reranking_route':
          patch[field] = readModelRerankingRoute(value[field], { modelName, hasRerankCapability: true });
          break;
        case 'image_generation_route':
          patch[field] = readModelImageGenerationRoute(value[field], { modelName, hasImageGenerationCapability: true });
          break;
        case 'document_ocr_route':
          patch[field] = readDocumentOcrRoute(value[field], { modelName, hasDocumentOcrCapability: true });
          break;
        case 'transcription_route':
          patch[field] = readTranscriptionRoute(value[field], { modelName, hasAudioTranscriptionCapability: true });
          break;
      }
    } catch (error) {
      return { success: false, reason: error instanceof Error ? error.message : `${field} 无效` };
    }
  }

  if ('model_name' in value && submitted.length === 0) {
    return {
      success: false,
      reason: '更新 model_name 时必须原子更新对应的推理 route',
    };
  }

  return { success: true, patch };
}
