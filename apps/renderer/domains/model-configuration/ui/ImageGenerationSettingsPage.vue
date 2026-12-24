<template>
  <CapabilityModelAdditionView
    v-if="addition.addingKind.value"
    :kind="addition.addingKind.value"
    parent-title-key="settings.tabs.imageGeneration"
    @finished="addition.finish()"
  />
  <SettingsPage
    v-else
    :title="settingsMessage('settings.tabs.imageGeneration')"
  >
    <template #actions>
      <AddModelButton
        :label="settingsMessage('settings.models.add.imageGeneration')"
        @click="addition.start(KIND)"
      />
    </template>
    <SettingsSection>
      <CapabilityModelSelectRow
        :kind="KIND"
        select-id="imageGenerationModelSelect"
      />
    </SettingsSection>
    <SettingsSection
      v-if="hasCapabilityModelEntries(models)"
      :title="settingsMessage('settings.models.added')"
    >
      <AddedCapabilityModelList :kind="KIND" />
    </SettingsSection>
    <SettingsSection
      v-if="models.available.length > 0"
      :title="settingsMessage('settings.models.providerModels.title')"
    >
      <AvailableProviderModelList :models="models.available" />
    </SettingsSection>
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { SettingsPage, SettingsSection, useSettingsLocalization } from '@/domains/settings/public';
import { useModelPickerReadModel } from '../features/model-picker';
import {
  hasCapabilityModelEntries,
  projectCapabilityModels,
} from '../functions/projectCapabilityModels';
import type { ModelSettingsEntry } from '../definitions/modelSettingsPages';
import { useModelAddition } from '../orchestration/useModelAddition';
import AddedCapabilityModelList from './AddedCapabilityModelList.vue';
import AddModelButton from './AddModelButton.vue';
import AvailableProviderModelList from './AvailableProviderModelList.vue';
import CapabilityModelAdditionView from './CapabilityModelAdditionView.vue';
import CapabilityModelSelectRow from './CapabilityModelSelectRow.vue';

const KIND = 'image_generation';

const props = defineProps<{
  /** 从别处直达添加时由设置壳转交；用户自己翻到这一页时没有。 */
  readonly entry?: ModelSettingsEntry;
}>();

const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const addition = useModelAddition([KIND], () => props.entry);
const models = computed(() => projectCapabilityModels(modelPicker.snapshot.value, KIND));
</script>
