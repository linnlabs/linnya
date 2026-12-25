import type { CustomCapabilityApiFormat } from '@app/schemas/custom-api-onboarding';
import type { SettingsMessageKey } from '@/domains/settings/public';

export interface CustomCapabilityAddressPresentation {
  readonly example: string;
  readonly hintKey: SettingsMessageKey;
}

export function getCustomCapabilityAddressPresentation(
  format: CustomCapabilityApiFormat
): CustomCapabilityAddressPresentation {
  switch (format) {
    case 'openai_embeddings':
      return {
        example: 'https://api.example.com/v1',
        hintKey: 'settings.addModel.capability.addressHint.embeddings',
      };
    case 'cohere_rerank':
      return {
        example: 'https://api.cohere.com/v2',
        hintKey: 'settings.addModel.capability.addressHint.rerank',
      };
    case 'openai_images_generations':
      return {
        example: 'https://api.example.com/v1',
        hintKey: 'settings.addModel.capability.addressHint.images',
      };
    case 'paddle_layout_parsing':
      return {
        example: 'https://example.com/layout-parsing',
        hintKey: 'settings.addModel.capability.addressHint.paddleLayoutParsing',
      };
    case 'paddle_ocr_jobs':
      return {
        example: 'https://example.com',
        hintKey: 'settings.addModel.capability.addressHint.paddleOcrJobs',
      };
    case 'openai_audio_transcriptions':
      return {
        example: 'https://api.example.com/v1',
        hintKey: 'settings.addModel.capability.addressHint.audioTranscriptions',
      };
    case 'dashscope_audio_chat_completions':
      return {
        example: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        hintKey: 'settings.addModel.capability.addressHint.dashscopeAsr',
      };
  }
}
