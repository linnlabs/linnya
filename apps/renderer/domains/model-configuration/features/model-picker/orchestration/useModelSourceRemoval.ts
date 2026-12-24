import { ref, type Ref } from 'vue';
import type { AlertDialogSection } from '@linnya/renderer-ui';
import type { SettingsMessageResolver } from '@/domains/settings/public';
import { confirm } from '@shared/composables/confirmDialog';
import { CAPABILITY_MODEL_KINDS } from '../../../definitions/capabilityModelKinds';
import { resolveCapabilityModelKind } from '../../../functions/resolveCapabilityModelKind';
import { removeCustomApiProviderModels } from '../../../orchestration/removeCustomApiProviderModels';
import { removeModelSource } from '../../../orchestration/removeModelSource';
import type { ModelVisibilitySource } from '../functions/projectModelVisibilitySources';
import { buildUnadmittedRemovalSections } from '../functions/unadmittedModelPresentation';

type ProviderSource = Extract<ModelVisibilitySource, { kind: 'provider' }>;
type CustomProviderSource = Extract<ModelVisibilitySource, { kind: 'custom_provider' }>;

export interface ModelSourceRemoval {
  readonly isRemoving: Readonly<Ref<boolean>>;
  readonly error: Ref<string | null>;
  removeProvider(source: ProviderSource): Promise<void>;
  removeCustomProvider(source: CustomProviderSource): Promise<void>;
}

/** 删除整个来源：先把会连带删掉的东西逐条列给用户，确认后再提交，失败与部分失败分别说明。 */
export function useModelSourceRemoval(settingsMessage: SettingsMessageResolver): ModelSourceRemoval {
  const isRemoving = ref(false);
  const error = ref<string | null>(null);

  /** 图片生成等模型不在当前列表里，用户看不到它们，确认框必须写明。 */
  function otherKindSections(
    models: ProviderSource['otherKindModels']
  ): readonly AlertDialogSection[] {
    if (models.length === 0) return [];
    return [
      {
        title: settingsMessage('settings.modelPicker.removeProvider.otherKindsSection', {
          count: models.length,
        }),
        items: models.map(model => {
          const kind = resolveCapabilityModelKind(model);
          return kind
            ? settingsMessage('settings.modelPicker.removeProvider.otherKindItem', {
                modelName: model.display_name,
                kind: settingsMessage(CAPABILITY_MODEL_KINDS[kind].labelKey),
              })
            : model.display_name;
        }),
      },
    ];
  }

  async function run(remove: () => Promise<string | null>): Promise<void> {
    isRemoving.value = true;
    error.value = null;
    try {
      error.value = await remove();
    } catch (failure: unknown) {
      console.error('[ModelVisibility] 删除模型来源失败', {
        errorName: failure instanceof Error ? failure.name : 'UnknownError',
      });
      error.value = settingsMessage('settings.modelPicker.removeProvider.failed');
    } finally {
      isRemoving.value = false;
    }
  }

  async function removeProvider(source: ProviderSource): Promise<void> {
    if (isRemoving.value) return;
    // 用户 2026-11-26 定：删除正式 Provider 时一并删除它的无效成员，确认框列出；否则只剩停用成员的 Provider 删不掉。
    const confirmed = await confirm({
      title: settingsMessage('settings.modelPicker.removeProvider'),
      message: settingsMessage('settings.modelPicker.removeProvider.confirm'),
      confirmText: settingsMessage('settings.modelPicker.deleteConfirm'),
      sections: [
        ...otherKindSections(source.otherKindModels),
        ...buildUnadmittedRemovalSections(
          source.unadmittedModels,
          settingsMessage('settings.modelPicker.removeProvider.invalidSection', {
            count: source.unadmittedModels.length,
          })
        ),
      ],
      isDangerousAction: true,
    });
    if (!confirmed) return;
    await run(async () => {
      const targets = {
        modelConfigIds: [...source.models, ...source.otherKindModels].flatMap(model =>
          model.materialized ? [model.model_config_id] : []
        ),
        unadmittedModelConfigIds: source.unadmittedModels.map(model => model.model_config_id),
      };
      const result = await removeModelSource(targets);
      if (result.failure) {
        return settingsMessage('settings.modelPicker.removeProvider.partialFailed', {
          removed: result.removedModelIds.length,
          total: targets.modelConfigIds.length + targets.unadmittedModelConfigIds.length,
        });
      }
      return result.synchronizationFailed
        ? settingsMessage('settings.modelPicker.modelsRemovedSyncFailed')
        : null;
    });
  }

  async function removeCustomProvider(source: CustomProviderSource): Promise<void> {
    if (isRemoving.value) return;
    const confirmed = await confirm({
      title: settingsMessage('settings.modelPicker.removeCustomProvider.title'),
      message: settingsMessage('settings.modelPicker.removeCustomProvider.confirm', {
        providerName: source.displayName,
        count: source.models.length + source.otherKindModels.length,
      }),
      confirmText: settingsMessage('settings.modelPicker.deleteConfirm'),
      // 后端删除分组时按同一归属连带删掉这些条目及其连接与独占 Key，这里先列给用户看。
      sections: [
        ...otherKindSections(source.otherKindModels),
        ...buildUnadmittedRemovalSections(
          source.unadmittedModels,
          settingsMessage('settings.modelPicker.removeCustomProvider.invalidSection', {
            count: source.unadmittedModels.length,
          })
        ),
      ],
      isDangerousAction: true,
    });
    if (!confirmed) return;
    await run(async () => {
      const result = await removeCustomApiProviderModels(source.providerName);
      return result.synchronizationFailed
        ? settingsMessage('settings.modelPicker.removedSyncFailed')
        : null;
    });
  }

  return { isRemoving, error, removeProvider, removeCustomProvider };
}
