import { describe, expect, it } from 'vitest';
import { ONE_SHOT_PURPOSES, PromptKeys } from '@app/schemas';

import type { ModelCatalogItem } from '../../model-catalog';
import type { ModelPurposeSelections } from '../definitions/modelPurposeBindings';
import {
  findAuxiliaryModelPurposeDefinition,
  ModelPurposeDefaultStrategy,
  ModelPurposeReasoningStrategy,
} from '../definitions/modelPurposes';
import { modelSupportsBindingSlot } from './modelCapabilities';
import {
  resolveAuxiliaryModelId,
  resolveAuxiliaryModelMode,
  resolveAuxiliaryPurposeExecutionBinding,
  resolveImageGenerationModelId,
  resolveImageVisionModelId,
  resolvePdfOcrModelId,
  resolvePrimaryModelId,
  resolvePrimaryReasoningEffort,
  type ModelPurposeResolutionContext,
} from './resolveModelPurposeBindings';

const emptySelections: ModelPurposeSelections = {
  primaryModelId: null,
  primaryReasoningEffort: null,
  auxiliaryModelIds: {},
  auxiliaryModelMode: null,
  embeddingModelId: null,
  rerankModelId: null,
  pdfOcrModelId: null,
  imageVisionModelId: null,
  imageGenerationModelId: null,
  transcriptionModelId: null,
};

function context(
  models: readonly ModelCatalogItem[],
  selections: Partial<ModelPurposeSelections> = {},
  pickerHiddenModelIds: ReadonlySet<string> = new Set(),
): ModelPurposeResolutionContext {
  return {
    models,
    selections: { ...emptySelections, ...selections },
    pickerHiddenModelIds,
  };
}

describe('model purpose resolution', () => {
  it('主模型选择、默认值和 reasoning 降级共享同一个目录快照', () => {
    const models: ModelCatalogItem[] = [
      {
        id: 'reasoner',
        catalog_source: 'user',
        capabilities: ['chat'],
        ui_visibility: ['chat'],
        reasoning: { supported_efforts: ['low', 'high'], default_effort: 'high' },
      },
    ];
    const resolutionContext = context(models, { primaryReasoningEffort: 'xhigh' });

    expect(resolvePrimaryModelId(resolutionContext)).toBe('reasoner');
    expect(resolvePrimaryReasoningEffort(resolutionContext)).toBe('high');
  });

  it('默认目录里的开发模型不会成为隐式主模型', () => {
    const models: ModelCatalogItem[] = [
      { id: 'mock-debug-chat', catalog_source: 'default', capabilities: ['chat'], ui_visibility: ['chat1'] },
    ];

    expect(resolvePrimaryModelId(context(models))).toBeNull();
  });

  it('选中的模型已不在目录里时返回空，不悄悄换成别的模型', () => {
    const models: ModelCatalogItem[] = [
      { id: 'primary', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
    ];
    // 例如旧版本选过、现已不再下发的 Cloud 模型。
    const resolutionContext = context(models, {
      primaryModelId: 'cloud-removed',
      auxiliaryModelIds: { autocomplete: 'cloud-removed' },
    });

    expect(resolvePrimaryModelId(resolutionContext)).toBeNull();
    expect(resolveAuxiliaryModelId(resolutionContext, 'autocomplete')).toBeNull();
  });

  it('图片理解默认值优先避开文档上传 OCR 模型', () => {
    const models: ModelCatalogItem[] = [
      {
        id: 'document-ocr',
        catalog_source: 'default',
        capabilities: ['vision', 'document_ocr'],
        ui_visibility: ['vision'],
        document_ocr_route: {
          api_surface: 'paddle_layout_parsing',
          capability_id: 'host:paddle-ocr-layout-parsing',
          endpoint_id: 'paddleocr',
          endpoint_model_id: 'document-ocr',
          base_url: 'https://example.test/layout-parsing',
          auth_profile: 'token',
          mode: 'document_upload',
          supports_abort_signal: true,
          attempt_timeout_ms: 300_000,
        },
      },
      {
        id: 'page-vision',
        catalog_source: 'default',
        capabilities: ['vision'],
        ui_visibility: ['vision'],
      },
    ];

    expect(resolveImageVisionModelId(context(models))).toBe('page-vision');
  });

  it('只收图片的 OCR 模型也能识别 PDF，可以选用；没有选择时优先直接收整份文档的', () => {
    const ocr = (id: string, mode: 'document_upload' | 'page_image'): ModelCatalogItem => ({
      id,
      catalog_source: 'user',
      capabilities: ['document_ocr'],
      ui_visibility: [],
      document_ocr_route: {
        api_surface: 'paddle_layout_parsing',
        capability_id: 'host:paddle-ocr-layout-parsing',
        endpoint_id: 'ocr',
        endpoint_model_id: id,
        base_url: 'https://example.com/layout-parsing',
        auth_profile: 'token',
        mode,
        supports_abort_signal: true,
        attempt_timeout_ms: 120_000,
      },
    });
    const pageImage = ocr('page-image', 'page_image');
    const upload = ocr('upload', 'document_upload');

    expect(resolvePdfOcrModelId(context([pageImage]))).toBe('page-image');
    expect(resolvePdfOcrModelId(context([pageImage, upload]))).toBe('upload');
    expect(modelSupportsBindingSlot(pageImage, 'pdf_ocr')).toBe(true);
  });

  it('图片生成在没有显式选择时使用目录中的有效默认模型', () => {
    const models: ModelCatalogItem[] = [
      {
        id: 'image-default',
        catalog_source: 'default',
        capabilities: ['image_generation'],
        ui_visibility: ['image_generation'],
      },
      {
        id: 'image-selected',
        catalog_source: 'default',
        capabilities: ['image_generation'],
        ui_visibility: ['image_generation'],
      },
    ];

    expect(resolveImageGenerationModelId(context(models))).toBe('image-default');
    expect(resolveImageGenerationModelId(context(models, {
      imageGenerationModelId: 'image-selected',
    }))).toBe('image-selected');
  });

  it('目录中没有图片生成模型时不制造默认绑定', () => {
    const models: ModelCatalogItem[] = [
      { id: 'chat-only', catalog_source: 'default', capabilities: ['chat'] },
    ];

    expect(resolveImageGenerationModelId(context(models))).toBeNull();
  });

  describe('对话标题模型', () => {
    const chatModels: ModelCatalogItem[] = [
      { id: 'primary-a', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
      { id: 'primary-b', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
      { id: 'title-flash', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
    ];

    it('未单独选择标题模型时跟随主模型，主模型变化后继续跟随', () => {
      expect(resolveAuxiliaryModelId(
        context(chatModels, { primaryModelId: 'primary-a' }),
        'conversation_title'
      )).toBe('primary-a');
      expect(resolveAuxiliaryModelId(
        context(chatModels, { primaryModelId: 'primary-b' }),
        'conversation_title'
      )).toBe('primary-b');
    });

    it('主模型未显式选择时，标题跟随主模型的有效默认值', () => {
      expect(resolveAuxiliaryModelId(context(chatModels), 'conversation_title')).toBe(
        resolvePrimaryModelId(context(chatModels))
      );
      expect(resolveAuxiliaryModelId(context(chatModels), 'conversation_title')).toBe('primary-a');
    });

    it('显式选择的标题模型优先于主模型', () => {
      expect(resolveAuxiliaryModelId(
        context(chatModels, {
          primaryModelId: 'primary-a',
          auxiliaryModelIds: { conversation_title: 'title-flash' },
        }),
        'conversation_title'
      )).toBe('title-flash');
    });

    it('清除显式选择后回到跟随主模型', () => {
      const selected = context(chatModels, {
        primaryModelId: 'primary-b',
        auxiliaryModelIds: { conversation_title: 'title-flash' },
      });
      const cleared = context(chatModels, {
        primaryModelId: 'primary-b',
        auxiliaryModelIds: { conversation_title: null },
      });

      expect(resolveAuxiliaryModelId(selected, 'conversation_title')).toBe('title-flash');
      expect(resolveAuxiliaryModelId(cleared, 'conversation_title')).toBe('primary-b');
    });

    it('标题模型与主模型都不可用时没有有效模型，也不会借用其他用途默认值', () => {
      const devOnly: ModelCatalogItem[] = [
        { id: 'mock-debug-chat', catalog_source: 'default', capabilities: ['chat'], ui_visibility: ['chat'] },
      ];

      expect(resolveAuxiliaryModelId(context([]), 'conversation_title')).toBeNull();
      expect(resolveAuxiliaryModelId(context(devOnly), 'conversation_title')).toBeNull();
    });

    it('默认策略被声明为跟随主模型，设置页据此提供“使用主模型”选项', () => {
      expect(findAuxiliaryModelPurposeDefinition('conversation_title')?.defaultStrategy).toBe(
        ModelPurposeDefaultStrategy.PRIMARY_MODEL
      );
    });
  });

  it('五个一次性用途都在注册表里声明默认模型与思考强度策略，且统一解析函数按策略输出执行绑定', () => {
    for (const purpose of ONE_SHOT_PURPOSES) {
      expect(findAuxiliaryModelPurposeDefinition(purpose)).toBeDefined();
    }
    expect(findAuxiliaryModelPurposeDefinition(PromptKeys.AUTOCOMPLETE)).toMatchObject({
      defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
      reasoningStrategy: ModelPurposeReasoningStrategy.LOWEST_SUPPORTED,
    });
    expect(findAuxiliaryModelPurposeDefinition(PromptKeys.TRANSLATION)).toMatchObject({
      defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
      reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
    });
    expect(findAuxiliaryModelPurposeDefinition(PromptKeys.WRITING)).toMatchObject({
      defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
      reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
    });
    expect(findAuxiliaryModelPurposeDefinition(PromptKeys.AUDIO_SUMMARY)).toMatchObject({
      defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
      reasoningStrategy: ModelPurposeReasoningStrategy.FOLLOW_PRIMARY,
    });
    expect(findAuxiliaryModelPurposeDefinition(PromptKeys.CONVERSATION_TITLE)).toMatchObject({
      defaultStrategy: ModelPurposeDefaultStrategy.PRIMARY_MODEL,
      reasoningStrategy: ModelPurposeReasoningStrategy.LOWEST_SUPPORTED,
    });

    const models: ModelCatalogItem[] = [
      {
        id: 'primary-model',
        catalog_source: 'user',
        capabilities: ['chat'],
        ui_visibility: ['chat'],
        reasoning: { supported_efforts: ['off', 'high'], default_effort: 'high' },
      },
      {
        id: 'title-model',
        catalog_source: 'user',
        capabilities: ['chat'],
        ui_visibility: ['chat'],
        reasoning: { supported_efforts: ['high', 'medium'], default_effort: 'high' },
      },
    ];
    const resolutionContext = context(models, {
      primaryModelId: 'primary-model',
      primaryReasoningEffort: 'high',
      auxiliaryModelIds: { conversation_title: 'title-model' },
    });

    expect(resolveAuxiliaryPurposeExecutionBinding(resolutionContext, PromptKeys.AUTOCOMPLETE)).toEqual({
      modelId: 'primary-model',
      reasoningEffort: 'off',
    });
    expect(resolveAuxiliaryPurposeExecutionBinding(resolutionContext, PromptKeys.WRITING)).toEqual({
      modelId: 'primary-model',
      reasoningEffort: 'high',
    });
    expect(resolveAuxiliaryPurposeExecutionBinding(resolutionContext, PromptKeys.CONVERSATION_TITLE)).toEqual({
      modelId: 'title-model',
      reasoningEffort: 'medium',
    });
  });

  describe('使用推荐的配置', () => {
    const models: ModelCatalogItem[] = ['main', 'own', 'graph'].map(id => ({
      id,
      catalog_source: 'user',
      capabilities: ['chat'],
      ui_visibility: ['chat'],
    }));
    const mode = (selections: Partial<ModelPurposeSelections>) =>
      resolveAuxiliaryModelMode({ ...emptySelections, ...selections });

    it('没有保存过时按已有选择推断；知识图谱和已清空的选择不算自己配过', () => {
      expect(mode({})).toBe('recommended');
      expect(mode({ auxiliaryModelIds: { writing: null } })).toBe('recommended');
      expect(mode({ auxiliaryModelIds: { knowledge_graph_extraction: 'graph' } })).toBe(
        'recommended'
      );
      expect(mode({ auxiliaryModelIds: { writing: 'own' } })).toBe('custom');
      expect(mode({ auxiliaryModelIds: { writing: 'own' }, auxiliaryModelMode: 'recommended' })).toBe(
        'recommended'
      );
    });

    it('推荐配置只忽略跟随主模型的用途自己的选择，知识图谱不受影响', () => {
      const selections = {
        primaryModelId: 'main',
        auxiliaryModelIds: { writing: 'own', knowledge_graph_extraction: 'graph' },
      };
      const recommended = context(models, { ...selections, auxiliaryModelMode: 'recommended' });
      expect(resolveAuxiliaryModelId(recommended, PromptKeys.WRITING)).toBe('main');
      expect(resolveAuxiliaryModelId(recommended, PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION)).toBe('graph');
      const custom = context(models, { ...selections, auxiliaryModelMode: 'custom' });
      expect(resolveAuxiliaryModelId(custom, PromptKeys.WRITING)).toBe('own');
      expect(
        resolveAuxiliaryModelId(context(models), PromptKeys.KNOWLEDGE_GRAPH_EXTRACTION)
      ).toBeNull();
    });
  });
});
