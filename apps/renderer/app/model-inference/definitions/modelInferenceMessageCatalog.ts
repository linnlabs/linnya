import type { MessageCatalogContribution } from '@app/localization';

export const MODEL_INFERENCE_MESSAGE_FALLBACKS = {
  'modelInference.oneShot.dedicatedModelUnavailable':
    '尚未为该功能配置可用模型，请先在设置的“模型配置”中选择模型。',
  'modelInference.oneShot.modelUnavailable':
    '暂无可用模型，请先在设置中添加或配置模型。',
  'modelInference.oneShot.failure.generic': 'AI 生成失败，请稍后重试。',
  'modelInference.oneShot.failure.quotaExhausted':
    '模型额度不足，AI 生成未完成。请检查额度或更换模型。',
  'modelInference.oneShot.failure.providerLimit':
    '模型额度不足或请求过于频繁，AI 生成未完成。请检查额度或稍后重试。',
  'modelInference.oneShot.failure.rateLimited':
    '模型服务请求过于频繁，AI 生成未完成。请稍后重试。',
  'modelInference.oneShot.failure.accessDenied':
    '模型服务拒绝访问，AI 生成未完成。请在设置中检查密钥或登录状态。',
  'modelInference.oneShot.failure.connectionLost':
    '与模型服务的连接中断，AI 生成未完成。请检查网络后重试。',
  'modelInference.oneShot.failure.modelRejected':
    '所选模型不可用，请在设置中检查模型配置。',
  'modelInference.oneShot.failure.contentFiltered':
    '模型服务已过滤生成内容，请调整要求后重试。',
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
      'modelInference.oneShot.failure.generic': 'AI generation failed. Try again later.',
      'modelInference.oneShot.failure.quotaExhausted':
        'The model quota is exhausted, so AI generation did not finish. Check the quota or choose another model.',
      'modelInference.oneShot.failure.providerLimit':
        'The model quota may be exhausted or requests may be too frequent, so AI generation did not finish. Check your quota or try again later.',
      'modelInference.oneShot.failure.rateLimited':
        'The model service received too many requests, so AI generation did not finish. Try again later.',
      'modelInference.oneShot.failure.accessDenied':
        'The model service denied access, so AI generation did not finish. Check the key or sign-in status in Settings.',
      'modelInference.oneShot.failure.connectionLost':
        'The connection to the model service was lost, so AI generation did not finish. Check your network and try again.',
      'modelInference.oneShot.failure.modelRejected':
        'The selected model is unavailable. Check the model configuration in Settings.',
      'modelInference.oneShot.failure.contentFiltered':
        'The model service filtered the generated content. Adjust your request and try again.',
    },
  },
};
