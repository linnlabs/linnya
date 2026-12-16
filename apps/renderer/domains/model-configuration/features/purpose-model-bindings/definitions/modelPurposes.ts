import {
  PromptKeys,
  type OneShotPurpose,
} from '@app/schemas';

export const ModelPurposeDefaultStrategy = {
  FIXED_MODEL: 'fixed_model',
  PRIMARY_MODEL: 'primary_model',
} as const;

export type ModelPurposeDefaultStrategy =
  typeof ModelPurposeDefaultStrategy[keyof typeof ModelPurposeDefaultStrategy];

/**
 * 辅助用途的思考强度策略：
 * - follow_primary：沿用主模型当前思考档位；
 * - lowest_supported：取最终所选模型支持的最弱思考档（短输出、不值得等待深度思考的用途）。
 */
export const ModelPurposeReasoningStrategy = {
  FOLLOW_PRIMARY: 'follow_primary',
  LOWEST_SUPPORTED: 'lowest_supported',
} as const;

export type ModelPurposeReasoningStrategy =
  typeof ModelPurposeReasoningStrategy[keyof typeof ModelPurposeReasoningStrategy];

export type AuxiliaryModelPurposeKey =
  | OneShotPurpose
  | typeof PromptKeys.ANNOTATION
  | typeof PromptKeys.REVIEW
  | typeof PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION;

export interface AuxiliaryModelPurposeDefinition {
  readonly purposeKey: AuxiliaryModelPurposeKey;
  readonly defaultStrategy: ModelPurposeDefaultStrategy;
  readonly reasoningStrategy: ModelPurposeReasoningStrategy;
  readonly defaultModelId?: string;
}

export type AuxiliaryModelSelections = Partial<Record<AuxiliaryModelPurposeKey, string | null>>;

/**
 * 辅助与一次性用途的模型配置唯一登记表。
 *
 * 规则仅归 Renderer 配置域拥有：未单独选模型时的默认策略与思考档位策略都写在这里，
 * 避免与共享合同包或其他模块出现第二份规则。
 */
export const AUXILIARY_MODEL_PURPOSE_REGISTRY = [
  {
    purposeKey: PromptKeys.AUTOCOMPLETE,
    defaultStrategy: ModelPurposeDefaultStrategy.FIXED_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
  {
    purposeKey: PromptKeys.TRANSLATION,
    defaultStrategy: ModelPurposeDefaultStrategy.FIXED_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
  {
    purposeKey: PromptKeys.AUDIO_SUMMARY,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
  {
    purposeKey: PromptKeys.WRITING,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
  {
    purposeKey: PromptKeys.ANNOTATION,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
  {
    purposeKey: PromptKeys.REVIEW,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
  {
    // 未单独选择标题模型时跟随主模型（读时解析，不把主模型 ID 写进用户配置）；标题不需要深度思考，取所选模型最弱档。
    purposeKey: PromptKeys.CONVERSATION_TITLE,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.LOWEST_SUPPORTED,
  },
  {
    purposeKey: PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION,
    defaultStrategy: ModelPurposeDefaultStrategy.FIXED_MODEL,
    reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
  },
] as const satisfies readonly AuxiliaryModelPurposeDefinition[];

type RegisteredAuxiliaryPurposeKey = (typeof AUXILIARY_MODEL_PURPOSE_REGISTRY)[number]['purposeKey'];
type MissingOneShotPurpose = Exclude<OneShotPurpose, RegisteredAuxiliaryPurposeKey>;
type AssertNever<T extends never> = T;
/** 编译期约束：@app/schemas 的每个 OneShotPurpose 都必须登记在 AUXILIARY_MODEL_PURPOSE_REGISTRY 中。 */
export type AssertAllOneShotPurposesRegistered = AssertNever<MissingOneShotPurpose>;

export const AUXILIARY_MODEL_PURPOSE_KEYS: readonly AuxiliaryModelPurposeKey[] =
  AUXILIARY_MODEL_PURPOSE_REGISTRY.map(purpose => purpose.purposeKey);

export const DOCUMENT_AUXILIARY_MODEL_PURPOSE_KEYS = [
  PromptKeys.AUTOCOMPLETE,
  PromptKeys.TRANSLATION,
  PromptKeys.AUDIO_SUMMARY,
  PromptKeys.WRITING,
  PromptKeys.ANNOTATION,
  PromptKeys.REVIEW,
] as const satisfies readonly AuxiliaryModelPurposeKey[];

export const GLOBAL_AUXILIARY_MODEL_PURPOSE_KEYS = [
  PromptKeys.CONVERSATION_TITLE,
  PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION,
] as const satisfies readonly AuxiliaryModelPurposeKey[];

export function isAuxiliaryModelPurposeKey(value: string): value is AuxiliaryModelPurposeKey {
  return AUXILIARY_MODEL_PURPOSE_KEYS.some(purposeKey => purposeKey === value);
}

export function findAuxiliaryModelPurposeDefinition(
  purposeKey: string,
): AuxiliaryModelPurposeDefinition | undefined {
  return AUXILIARY_MODEL_PURPOSE_REGISTRY.find(purpose => purpose.purposeKey === purposeKey);
}

function selectPurposes(
  purposeKeys: readonly AuxiliaryModelPurposeKey[],
): readonly AuxiliaryModelPurposeDefinition[] {
  const keys = new Set(purposeKeys);
  return AUXILIARY_MODEL_PURPOSE_REGISTRY.filter(purpose => keys.has(purpose.purposeKey));
}

export const DOCUMENT_AUXILIARY_MODEL_PURPOSES = selectPurposes(
  DOCUMENT_AUXILIARY_MODEL_PURPOSE_KEYS,
);

export const GLOBAL_AUXILIARY_MODEL_PURPOSES = selectPurposes(
  GLOBAL_AUXILIARY_MODEL_PURPOSE_KEYS,
);
