import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';
import type { SettingsMessageKey } from '@/domains/settings/public';
import type { ModelBindingSlot } from '../features/purpose-model-bindings';

export interface CapabilityModelKindPresentation {
  readonly bindingSlot: ModelBindingSlot;
  readonly labelKey: SettingsMessageKey;
  readonly addKey: SettingsMessageKey;
  readonly emptyKey: SettingsMessageKey;
  readonly placeholderKey: SettingsMessageKey;
  readonly selectTitleKey: SettingsMessageKey;
}

/** 非对话模型各类的用途绑定与文案；新增一类时 TypeScript 会要求在这里补全。 */
export const CAPABILITY_MODEL_KINDS: Readonly<
  Record<CustomCapabilityModelKind, CapabilityModelKindPresentation>
> = {
  image_generation: {
    bindingSlot: 'image_generation',
    labelKey: 'settings.models.kind.imageGeneration',
    addKey: 'settings.models.add.imageGeneration',
    emptyKey: 'settings.models.empty.imageGeneration',
    placeholderKey: 'settings.modelConfig.imageGeneration.placeholder',
    selectTitleKey: 'settings.modelConfig.imageGeneration.selectTitle',
  },
  embedding: {
    bindingSlot: 'embedding',
    labelKey: 'settings.models.kind.embedding',
    addKey: 'settings.models.add.embedding',
    emptyKey: 'settings.models.empty.embedding',
    placeholderKey: 'settings.modelConfig.embedding.placeholder',
    selectTitleKey: 'settings.modelConfig.embedding.selectTitle',
  },
  rerank: {
    bindingSlot: 'rerank',
    labelKey: 'settings.models.kind.rerank',
    addKey: 'settings.models.add.rerank',
    emptyKey: 'settings.models.empty.rerank',
    placeholderKey: 'settings.modelConfig.rerank.placeholder',
    selectTitleKey: 'settings.modelConfig.rerank.selectTitle',
  },
  document_ocr: {
    bindingSlot: 'pdf_ocr',
    labelKey: 'settings.models.kind.documentOcr',
    addKey: 'settings.models.add.documentOcr',
    emptyKey: 'settings.models.empty.documentOcr',
    placeholderKey: 'settings.modelConfig.pdfOcr.placeholder',
    selectTitleKey: 'settings.modelConfig.pdfOcr.selectTitle',
  },
  audio_transcription: {
    bindingSlot: 'transcription',
    labelKey: 'settings.models.kind.audioTranscription',
    addKey: 'settings.models.add.audioTranscription',
    emptyKey: 'settings.models.empty.audioTranscription',
    placeholderKey: 'settings.modelConfig.transcription.placeholder',
    selectTitleKey: 'settings.modelConfig.transcription.selectTitle',
  },
};
