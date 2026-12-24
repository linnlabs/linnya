import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';

/** 设置窗里模型分组各页的 tab id；设置注册与所有直达入口共用，不在别处重复写字符串。 */
export const MODEL_SETTINGS_PAGE_IDS = {
  chatModels: 'chat-models',
  imageGeneration: 'image-generation',
  knowledgeRetrieval: 'knowledge-retrieval',
  fileRecognition: 'file-recognition',
  aiFeatures: 'ai-features',
} as const;

export type ModelSettingsPageId =
  (typeof MODEL_SETTINGS_PAGE_IDS)[keyof typeof MODEL_SETTINGS_PAGE_IDS];

/** 可以在设置里添加的模型种类；对话模型经供应商接入，其余各类经自定义 API 接入。 */
export type AddableModelKind = 'chat' | CustomCapabilityModelKind;

/** 打开模型设置页时带的参数：直接进入这一类模型的添加状态。 */
export type ModelSettingsEntry = Readonly<{ addModelKind: AddableModelKind }>;

/** 每种模型只在一页里添加、管理和选用。 */
export const MODEL_KIND_SETTINGS_PAGE: Readonly<Record<AddableModelKind, ModelSettingsPageId>> = {
  chat: MODEL_SETTINGS_PAGE_IDS.chatModels,
  image_generation: MODEL_SETTINGS_PAGE_IDS.imageGeneration,
  embedding: MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval,
  rerank: MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval,
  document_ocr: MODEL_SETTINGS_PAGE_IDS.fileRecognition,
  audio_transcription: MODEL_SETTINGS_PAGE_IDS.fileRecognition,
};
