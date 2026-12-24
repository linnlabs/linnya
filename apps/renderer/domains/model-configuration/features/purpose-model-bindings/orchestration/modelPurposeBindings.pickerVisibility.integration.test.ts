import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { PromptKeys } from '@app/schemas';
import type {
  ModelPickerMaterializedModel,
  ModelPickerSnapshot,
} from '@app/schemas/model-picker';

import { useModelCatalogStore } from '../../model-catalog';
import {
  loadModelPicker,
  setModelPickerModelVisibility,
  setModelPickerProviderVisibility,
  type ModelPickerGateway,
} from '../../model-picker';
import {
  readEffectiveAuxiliaryModelPurposeBinding,
  readEffectiveModelPurposeBinding,
  setModelPurposeBinding,
} from './modelPurposeBindings';

function chatModel(id: string): ModelPickerMaterializedModel {
  return {
    materialized: true,
    model_config_id: id,
    display_name: id,
    picker_enabled: true,
    runtime_available: true,
    capabilities: ['chat'],
    image_input: false,
  };
}

/** 模拟 Host 的模型显隐：显隐写入后返回新的快照，与真实网关一样整份替换。 */
function createPickerHost(initial: ModelPickerSnapshot): ModelPickerGateway {
  let snapshot = initial;
  const unsupported = (): Promise<ModelPickerSnapshot> => Promise.reject(new Error('unused'));
  return {
    load: async () => snapshot,
    refreshProviderModels: unsupported,
    activateProviderModel: unsupported,
    async setModelVisibility(modelConfigId, visible) {
      const toggle = (model: ModelPickerMaterializedModel) =>
        model.model_config_id === modelConfigId ? { ...model, picker_enabled: visible } : model;
      snapshot = {
        ...snapshot,
        providers: snapshot.providers.map(provider => ({
          ...provider,
          models: provider.models.map(model => (model.materialized ? toggle(model) : model)),
        })),
        custom_models: snapshot.custom_models.map(toggle),
      };
      return snapshot;
    },
    async setProviderVisibility(configuredProviderId, visible) {
      snapshot = {
        ...snapshot,
        providers: snapshot.providers.map(provider =>
          provider.configured_provider_id === configuredProviderId
            ? { ...provider, picker_enabled: visible }
            : provider
        ),
      };
      return snapshot;
    },
  };
}

function seedWorkspace(): ModelPickerGateway {
  // 目录顺序与真实情况一致：第一个可对话模型恰好是用户不想用的那个。
  useModelCatalogStore().replaceSnapshot({
    models: [
      { id: 'free-chat', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
      { id: 'provider-chat', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
      { id: 'custom-chat', catalog_source: 'user', capabilities: ['chat'], ui_visibility: ['chat'] },
    ],
  });
  return createPickerHost({
    providers: [
      {
        configured_provider_id: 'provider-a',
        provider_definition_id: 'provider-a',
        provider_connection_definition_id: 'provider-a-direct',
        display_name: 'Provider A',
        connection_display_name: 'Direct',
        can_refresh_models: false,
        kind: 'direct',
        credential_kind: 'api_key',
        picker_enabled: true,
        credential_available: true,
        models: [chatModel('free-chat'), chatModel('provider-chat')],
        unadmitted_models: [],
      },
    ],
    custom_models: [chatModel('custom-chat')],
    unassigned_unadmitted_models: [],
  });
}

describe('没有显式选择时的主模型默认值与“对话模型”页显隐', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('新 profile 没选过主模型：默认值跳过用户关掉的模型，跟随主模型的辅助用途一起变', async () => {
    const host = seedWorkspace();
    await loadModelPicker(host);
    expect(readEffectiveModelPurposeBinding('primary')).toBe('free-chat');

    await setModelPickerModelVisibility('free-chat', false, host);

    expect(readEffectiveModelPurposeBinding('primary')).toBe('provider-chat');
    expect(readEffectiveAuxiliaryModelPurposeBinding(PromptKeys.CONVERSATION_TITLE)).toBe(
      'provider-chat'
    );
  });

  it('整个 Provider 关掉时跳过它的全部模型；用户显式选中的模型即使被关掉也照用', async () => {
    const host = seedWorkspace();
    await loadModelPicker(host);
    await setModelPickerProviderVisibility('provider-a', false, host);
    expect(readEffectiveModelPurposeBinding('primary')).toBe('custom-chat');

    setModelPurposeBinding('primary', 'free-chat');
    expect(readEffectiveModelPurposeBinding('primary')).toBe('free-chat');
  });

  it('清掉本地存储后显式选择丢失，默认值同样不会回到已关掉的模型', async () => {
    const host = seedWorkspace();
    await loadModelPicker(host);
    await setModelPickerModelVisibility('free-chat', false, host);
    setModelPurposeBinding('primary', 'custom-chat');
    expect(readEffectiveModelPurposeBinding('primary')).toBe('custom-chat');

    // 本地存储清空等价于一份全新的 Pinia：目录与模型显隐从 Host 重读，主模型选择不再存在。
    setActivePinia(createPinia());
    const reloadedHost = seedWorkspace();
    await setModelPickerModelVisibility('free-chat', false, reloadedHost);
    await loadModelPicker(reloadedHost);

    expect(readEffectiveModelPurposeBinding('primary')).toBe('provider-chat');
  });

  it('能对话的模型全部关掉时仍按原顺序给出默认，不让对话变成未选模型', async () => {
    const host = seedWorkspace();
    await loadModelPicker(host);
    await setModelPickerProviderVisibility('provider-a', false, host);
    await setModelPickerModelVisibility('custom-chat', false, host);

    expect(readEffectiveModelPurposeBinding('primary')).toBe('free-chat');
  });
});
