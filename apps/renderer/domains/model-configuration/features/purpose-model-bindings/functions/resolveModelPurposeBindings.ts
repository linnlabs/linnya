import { REASONING_EFFORTS, resolveEffectiveEffort, type ReasoningEffort } from '@linnlabs/linnkit/contracts';

import type { ModelCatalogItem } from '../../model-catalog';
import type { ModelPurposeSelections } from '../definitions/modelPurposeBindings';
import {
  AUXILIARY_MODEL_PURPOSE_KEYS,
  findAuxiliaryModelPurposeDefinition,
  followsAuxiliaryModelMode,
  ModelPurposeDefaultStrategy,
  ModelPurposeReasoningStrategy,
  type AuxiliaryModelMode,
  type AuxiliaryModelPurposeKey,
} from '../definitions/modelPurposes';
import {
  isDocumentUploadOcrModel,
  isPdfOcrModel,
  modelHasCapability,
  modelHasVisibility,
} from './modelCapabilities';

export interface ModelPurposeResolutionContext {
  readonly models: readonly ModelCatalogItem[];
  readonly selections: ModelPurposeSelections;
  /** 用户在“对话模型”页关掉的模型；只影响没有显式选择时的主模型默认值。 */
  readonly pickerHiddenModelIds: ReadonlySet<string>;
}

function firstModelId(
  models: readonly ModelCatalogItem[],
  predicate: (model: ModelCatalogItem) => boolean,
): string | null {
  return models.find(predicate)?.id ?? null;
}

function resolveAvailableSelection(
  context: ModelPurposeResolutionContext,
  selectedId: string | null,
  defaultId: string | null,
): string | null {
  const hasModel = (modelId: string): boolean => context.models.some(model => model.id === modelId);
  if (selectedId) {
    // 选中的模型不在目录里时不悄悄换成默认模型，由调用方按“未选模型”处理。
    return hasModel(selectedId) ? selectedId : null;
  }
  return defaultId && hasModel(defaultId) ? defaultId : null;
}

function defaultPrimaryModelId(models: readonly ModelCatalogItem[]): string | null {
  return firstModelId(models, model => model.id === 'default-deepseek-reasoner')
    ?? firstModelId(models, model => modelHasVisibility(model, 'chat'))
    ?? firstModelId(models, model => modelHasCapability(model, 'chat'));
}

export function resolvePrimaryModelId(context: ModelPurposeResolutionContext): string | null {
  // 默认目录只有开发用 mock，不能成为隐式主模型；用户配置过模型才有默认。
  const configured = context.models.filter(model => model.catalog_source !== 'default');
  // 新 profile 或清过本地存储时没有显式选择，默认值不能落到用户在“对话模型”页关掉的模型
  // （曾因此让隔离实例用上已隐藏、服务端拒绝的模型）。用户把能对话的模型全部关掉时，
  // 仍按原顺序给一个默认，避免对话和插件生成在没有任何提示的情况下变成“未选模型”。
  const visible = configured.filter(model => !context.pickerHiddenModelIds.has(model.id));
  const defaultId = defaultPrimaryModelId(visible) ?? defaultPrimaryModelId(configured);
  return resolveAvailableSelection(context, context.selections.primaryModelId, defaultId);
}

export function resolvePrimaryReasoningEffort(
  context: ModelPurposeResolutionContext,
): ReasoningEffort | null {
  const modelId = resolvePrimaryModelId(context);
  const model = context.models.find(candidate => candidate.id === modelId);
  return resolveEffectiveEffort(context.selections.primaryReasoningEffort, model?.reasoning);
}

export function reasoningEffortOptionsForModel(
  models: readonly ModelCatalogItem[],
  modelId: string | null,
): readonly ReasoningEffort[] {
  return models.find(model => model.id === modelId)?.reasoning?.supported_efforts ?? [];
}

/** 模型支持的最弱思考档：有 off 时即 off；模型不声明思考档时返回 null。 */
export function lowestReasoningEffortForModel(
  models: readonly ModelCatalogItem[],
  modelId: string | null,
): ReasoningEffort | null {
  const efforts = reasoningEffortOptionsForModel(models, modelId);
  if (efforts.length === 0) return null;
  return [...efforts].sort((a, b) => REASONING_EFFORTS.indexOf(a) - REASONING_EFFORTS.indexOf(b))[0] ?? null;
}

export function resolveAuxiliaryPurposeDefaultModelId(
  context: ModelPurposeResolutionContext,
  purposeKey: AuxiliaryModelPurposeKey,
): string | null {
  const definition = findAuxiliaryModelPurposeDefinition(purposeKey);
  if (!definition) return null;
  if (definition.defaultStrategy === ModelPurposeDefaultStrategy.PRIMARY_MODEL) {
    return resolvePrimaryModelId(context);
  }
  return definition.defaultModelId ?? null;
}

export interface AuxiliaryPurposeExecutionBinding {
  readonly modelId: string | null;
  readonly reasoningEffort: ReasoningEffort | null;
}

/**
 * 当前生效的配置方式。没有保存过时按已有选择推断：逐项选过任何一个模型的用户继续用自己的配置，
 * 升级不改变他们的行为；其余用户默认使用推荐配置。
 */
export function resolveAuxiliaryModelMode(
  selections: Pick<ModelPurposeSelections, 'auxiliaryModelMode' | 'auxiliaryModelIds'>,
): AuxiliaryModelMode {
  if (selections.auxiliaryModelMode) return selections.auxiliaryModelMode;
  const hasOwnSelection = AUXILIARY_MODEL_PURPOSE_KEYS.some(
    purposeKey =>
      followsAuxiliaryModelMode(purposeKey) && Boolean(selections.auxiliaryModelIds[purposeKey]),
  );
  return hasOwnSelection ? 'custom' : 'recommended';
}

export function resolveAuxiliaryModelId(
  context: ModelPurposeResolutionContext,
  purposeKey: AuxiliaryModelPurposeKey,
): string | null {
  const ignoresOwnSelection =
    followsAuxiliaryModelMode(purposeKey) &&
    resolveAuxiliaryModelMode(context.selections) === 'recommended';
  return resolveAvailableSelection(
    context,
    ignoresOwnSelection ? null : context.selections.auxiliaryModelIds[purposeKey] ?? null,
    resolveAuxiliaryPurposeDefaultModelId(context, purposeKey),
  );
}

/**
 * 按用途登记表声明的默认模型策略与思考强度策略，基于同一份目录/选择快照一次性解析执行配置。
 *
 * - follow_primary：沿用用户为主模型选择的思考档位（不改写用户原选择）；
 * - lowest_supported：取最终所选模型支持的最弱思考档；模型不声明思考档时为 null。
 */
export function resolveAuxiliaryPurposeExecutionBinding(
  context: ModelPurposeResolutionContext,
  purposeKey: AuxiliaryModelPurposeKey,
): AuxiliaryPurposeExecutionBinding {
  const definition = findAuxiliaryModelPurposeDefinition(purposeKey);
  if (!definition) {
    throw new Error(`未知辅助模型用途：${purposeKey}`);
  }
  const modelId = resolveAuxiliaryModelId(context, purposeKey);
  const reasoningEffort =
    modelId === null
      ? null
      : definition.reasoningStrategy === ModelPurposeReasoningStrategy.LOWEST_SUPPORTED
        ? lowestReasoningEffortForModel(context.models, modelId)
        : context.selections.primaryReasoningEffort;
  return {
    modelId,
    reasoningEffort,
  };
}

export function resolveEmbeddingModelId(context: ModelPurposeResolutionContext): string | null {
  const defaultId = firstModelId(context.models, model => modelHasVisibility(model, 'embedding'))
    ?? firstModelId(context.models, model => modelHasCapability(model, 'embedding'));
  return resolveAvailableSelection(context, context.selections.embeddingModelId, defaultId);
}

export function resolveRerankModelId(context: ModelPurposeResolutionContext): string | null {
  const defaultId = firstModelId(context.models, model => modelHasVisibility(model, 'rerank'))
    ?? firstModelId(context.models, model => modelHasCapability(model, 'rerank'));
  return resolveAvailableSelection(context, context.selections.rerankModelId, defaultId);
}

export function resolvePdfOcrModelId(context: ModelPurposeResolutionContext): string | null {
  const defaultId = firstModelId(context.models, model => modelHasCapability(model, 'pdf_ocr_default'))
    ?? firstModelId(context.models, isDocumentUploadOcrModel)
    ?? firstModelId(context.models, isPdfOcrModel);
  return resolveAvailableSelection(context, context.selections.pdfOcrModelId, defaultId);
}

export function resolveImageVisionModelId(context: ModelPurposeResolutionContext): string | null {
  const defaultId = firstModelId(
    context.models,
    model => modelHasVisibility(model, 'vision') && !isDocumentUploadOcrModel(model),
  )
    ?? firstModelId(
      context.models,
      model => modelHasCapability(model, 'vision') && !isDocumentUploadOcrModel(model),
    )
    ?? firstModelId(context.models, model => modelHasVisibility(model, 'vision'))
    ?? firstModelId(context.models, model => modelHasCapability(model, 'vision'));
  return resolveAvailableSelection(context, context.selections.imageVisionModelId, defaultId);
}

export function resolveImageGenerationModelId(
  context: ModelPurposeResolutionContext,
): string | null {
  const defaultId = firstModelId(context.models, model => modelHasVisibility(model, 'image_generation'))
    ?? firstModelId(context.models, model => modelHasCapability(model, 'image_generation'));
  return resolveAvailableSelection(context, context.selections.imageGenerationModelId, defaultId);
}

export function resolveTranscriptionModelId(context: ModelPurposeResolutionContext): string | null {
  const defaultId = firstModelId(context.models, model => modelHasVisibility(model, 'audio_transcription'))
    ?? firstModelId(context.models, model => modelHasCapability(model, 'audio_transcription'));
  return resolveAvailableSelection(context, context.selections.transcriptionModelId, defaultId);
}
