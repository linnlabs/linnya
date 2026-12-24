import { defineAsyncComponent } from 'vue';

// 公开组件保持同一合同；读取模型状态不应顺带加载整套设置表单。
export const ChatModelsSettingsPage = defineAsyncComponent(() => import('./ui/ChatModelsSettingsPage.vue'));
export const ImageGenerationSettingsPage = defineAsyncComponent(() => import('./ui/ImageGenerationSettingsPage.vue'));
export const KnowledgeRetrievalSettingsPage = defineAsyncComponent(() => import('./ui/KnowledgeRetrievalSettingsPage.vue'));
export const FileRecognitionSettingsPage = defineAsyncComponent(() => import('./ui/FileRecognitionSettingsPage.vue'));
export { MODEL_SETTINGS_PAGE_IDS } from './definitions/modelSettingsPages';
export type { AddableModelKind, ModelSettingsPageId } from './definitions/modelSettingsPages';
export { openModelAddition } from './orchestration/openModelAddition';
export { loadProviderCatalog, useProviderCatalogReadModel } from './features/provider-catalog';
export type {
  ProviderCatalogGeneration,
  ProviderCatalogReadModel,
  ProviderDefinition,
  ProviderModelDefinition,
  ProviderSetupField,
} from './features/provider-catalog';
export {
  loadModelCatalog,
  synchronizeModelCatalogSnapshot,
  modelAcceptsUserImageInput,
  startModelCatalogLifecycle,
  stopModelCatalogLifecycle,
  useModelCatalogReadModel,
} from './features/model-catalog';
export {
  buildConversationModelSelectOptions,
  groupPickerModelsByBrand,
  listConversationModelNames,
  loadModelPicker,
  setModelPickerModelVisibility,
  setModelPickerProviderVisibility,
  startModelPickerLifecycle,
  stopModelPickerLifecycle,
  useModelPickerReadModel,
} from './features/model-picker';
export type {
  BuildConversationModelSelectOptionsInput,
  ConversationModelSelectOption,
  ConversationModelSelectOptionLabels,
  ModelPickerOperation,
  ModelPickerOperationError,
  ModelPickerReadModel,
} from './features/model-picker';
export type {
  ModelCatalogError,
  ModelCatalogItem,
  ModelCatalogOperation,
  ModelCatalogReadModel,
  ModelCatalogSnapshot,
} from './features/model-catalog';
export {
  AUXILIARY_MODEL_PURPOSE_KEYS,
  AUXILIARY_MODEL_PURPOSE_REGISTRY,
  DOCUMENT_AUXILIARY_MODEL_PURPOSE_KEYS,
  DOCUMENT_AUXILIARY_MODEL_PURPOSES,
  findAuxiliaryModelPurposeDefinition,
  CONVERSATION_AUXILIARY_MODEL_PURPOSES,
  isAuxiliaryModelPurposeKey,
  isDocumentUploadOcrModel,
  ModelPurposeReasoningStrategy,
  modelHasCapability,
  modelHasVisibility,
  modelSupportsBindingSlot,
  readAuxiliaryPurposeExecutionBinding,
  readEffectiveAuxiliaryModelPurposeBinding,
  readEffectiveModelPurposeBinding,
  captureModelPurposeSnapshot,
  readPrimaryReasoningEffort,
  readSelectedModelPurposeBinding,
  setAuxiliaryModelMode,
  setAuxiliaryModelPurposeBinding,
  setModelPurposeBinding,
  setPrimaryReasoningEffort,
  useModelPurposeBindings,
} from './features/purpose-model-bindings';
export type {
  AuxiliaryModelPurposeDefinition,
  AuxiliaryModelPurposeKey,
  AuxiliaryModelSelections,
  AuxiliaryPurposeExecutionBinding,
  ModelBindingSlot,
  ModelPurposeBindingsReadModel,
  ModelPurposeSelections,
} from './features/purpose-model-bindings';
export { deleteConfiguredModel } from './orchestration/deleteConfiguredModel';
export { shouldPromptForModelSetup } from './functions/shouldPromptForModelSetup';
export { removeModelSource } from './orchestration/removeModelSource';
export {
  getEmbeddingModelChangeImpactPort,
  registerEmbeddingModelChangeImpactPort,
  peekEmbeddingModelChangeImpactPort,
} from './ports/embeddingModelChangeImpactPort';
export { default as AuxiliaryModelPurposeSelectGroup } from './features/purpose-model-bindings/ui/AuxiliaryModelPurposeSelectGroup.vue';
export type {
  EmbeddingModelChangeImpact,
  EmbeddingModelChangeImpactPort,
} from './ports/embeddingModelChangeImpactPort';
