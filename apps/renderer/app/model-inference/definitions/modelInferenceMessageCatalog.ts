import type { MessageCatalogContribution } from '@app/localization';

export const MODEL_INFERENCE_MESSAGE_FALLBACKS = {
  'modelInference.oneShot.dedicatedModelUnavailable':
    '尚未为该功能配置可用模型，请先在设置的“模型配置”中选择模型。',
  'modelInference.oneShot.modelUnavailable':
    '暂无可用模型，请先在设置中添加或配置模型。',
} as const satisfies Readonly<Record<string, string>>;

export type ModelInferenceMessageKey = keyof typeof MODEL_INFERENCE_MESSAGE_FALLBACKS;

export const MODEL_INFERENCE_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'app-model-inference',
  catalogs: {
    'zh-CN': MODEL_INFERENCE_MESSAGE_FALLBACKS,
    'en-US': {
      'modelInference.oneShot.dedicatedModelUnavailable':
        'No model is configured for this feature. Select one under Model configuration in Settings first.',
      'modelInference.oneShot.modelUnavailable':
        'No model is available. Add or configure a model in Settings first.',
    },
  },
};
