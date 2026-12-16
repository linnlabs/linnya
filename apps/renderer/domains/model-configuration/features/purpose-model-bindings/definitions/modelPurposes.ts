import {
  ONE_SHOT_MODEL_SETTINGS,
  PromptKeys,
  type OneShotPurpose,
} from '@app/schemas';

export const ModelPurposeDefaultStrategy = {
  FIXED_MODEL: 'fixed_model',
  PRIMARY_MODEL: 'primary_model',
} as const;

export type ModelPurposeDefaultStrategy =
  typeof ModelPurposeDefaultStrategy[keyof typeof ModelPurposeDefaultStrategy];

export type AuxiliaryModelPurposeKey =
  | OneShotPurpose
  | typeof PromptKeys.ANNOTATION
  | typeof PromptKeys.REVIEW
  | typeof PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION;

export interface AuxiliaryModelPurposeDefinition {
  readonly purposeKey: AuxiliaryModelPurposeKey;
  readonly defaultStrategy: ModelPurposeDefaultStrategy;
  readonly defaultModelId?: string;
}

export type AuxiliaryModelSelections = Partial<Record<AuxiliaryModelPurposeKey, string | null>>;

/** 一次性用途的默认策略以 ONE_SHOT_MODEL_SETTINGS 为唯一事实源，不在配置域重复手写。 */
function oneShotPurposeDefinition<P extends OneShotPurpose>(purposeKey: P): {
  readonly purposeKey: P;
  readonly defaultStrategy: ModelPurposeDefaultStrategy;
} {
  return {
    purposeKey,
    defaultStrategy:
      ONE_SHOT_MODEL_SETTINGS[purposeKey].modelDefault === 'primary_model'
        ? ModelPurposeDefaultStrategy.PRIMARY_MODEL
        : ModelPurposeDefaultStrategy.FIXED_MODEL,
  };
}

export const AUXILIARY_MODEL_PURPOSE_REGISTRY = [
  oneShotPurposeDefinition(PromptKeys.AUTOCOMPLETE),
  oneShotPurposeDefinition(PromptKeys.TRANSLATION),
  oneShotPurposeDefinition(PromptKeys.AUDIO_SUMMARY),
  oneShotPurposeDefinition(PromptKeys.WRITING),
  {
    purposeKey: PromptKeys.ANNOTATION,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
  },
  {
    purposeKey: PromptKeys.REVIEW,
    defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
  },
  oneShotPurposeDefinition(PromptKeys.CONVERSATION_TITLE),
  {
    purposeKey: PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION,
    defaultStrategy: ModelPurposeDefaultStrategy.FIXED_MODEL,
  },
] as const satisfies readonly AuxiliaryModelPurposeDefinition[];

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
