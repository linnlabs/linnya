<template>
  <div class="added-capability-models">
    <SettingsList :bordered="false">
      <SettingsListRow
        v-for="model in models"
        :key="`${model.configuredProviderId}:${model.providerModelId}`"
        :title="model.displayName"
        :meta="model.sourceName"
      >
        <template #trailing>
          <BaseButton
            variant="plain"
            tone="accent"
            size="sm"
            :disabled="modelPicker.activeOperation.value !== null || !model.credentialAvailable"
            @click="add(model)"
          >
            {{ settingsMessage('settings.models.providerModels.add') }}
          </BaseButton>
        </template>
      </SettingsListRow>
    </SettingsList>
    <SettingsFeedback
      kind="error"
      :message="error"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton } from '@linnya/renderer-ui';
import {
  SettingsFeedback,
  SettingsList,
  SettingsListRow,
  useSettingsLocalization,
} from '@/domains/settings/public';
import { useModelPickerReadModel } from '../features/model-picker';
import type { AvailableProviderModel } from '../functions/projectCapabilityModels';
import { activateConfiguredProviderModel } from '../orchestration/activateConfiguredProviderModel';
import './AddedCapabilityModelList.css';

/** 已连接供应商自带的模型：地址和密钥都有了，点一下就能添加，不用再填表单。 */
defineProps<{ readonly models: readonly AvailableProviderModel[] }>();

const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const error = ref('');

async function add(model: AvailableProviderModel): Promise<void> {
  error.value = '';
  try {
    await activateConfiguredProviderModel(model.configuredProviderId, model.providerModelId);
  } catch (failure: unknown) {
    console.error('[ModelConfiguration] 添加供应商模型失败', {
      errorName: failure instanceof Error ? failure.name : 'UnknownError',
    });
    error.value = settingsMessage('settings.models.providerModels.addFailed');
  }
}
</script>
