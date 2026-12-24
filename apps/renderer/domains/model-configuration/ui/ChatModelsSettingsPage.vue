<template>
  <ChatProviderConnectionView
    v-if="addition.addingKind.value || hasNoProvider"
    :standalone="hasNoProvider"
    @back="addition.finish()"
    @connected="showConnectedSource"
  />
  <SettingsPage
    v-else
    :title="settingsMessage('settings.tabs.chatModels')"
  >
    <template #actions>
      <AddModelButton
        :label="settingsMessage('settings.models.add.chat')"
        @click="addition.start('chat')"
      />
    </template>
    <SettingsSection>
      <ModelSlotSelectRow
        slot-id="primary"
        select-id="primaryModelSelect"
        :label="settingsMessage('settings.modelConfig.primary.label')"
        :hint="settingsMessage('settings.modelConfig.primary.description')"
        placeholder-key="settings.modelConfig.primary.placeholder"
        select-title-key="settings.modelConfig.primary.selectTitle"
      />
      <SettingsFeedback
        kind="error"
        :message="catalogError"
      />
    </SettingsSection>
    <ModelVisibilitySettingsSection
      :activate-provider-model="activateConfiguredProviderModel"
      :initial-source-id="connectedSourceId"
    />
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  SettingsFeedback,
  SettingsPage,
  SettingsSection,
  useSettingsLocalization,
} from '@/domains/settings/public';
import { useModelCatalogReadModel } from '../features/model-catalog';
import { resolveModelCatalogErrorPresentation } from '../features/model-catalog/functions/modelCatalogErrorPresentation';
import { projectModelVisibilitySources, useModelPickerReadModel } from '../features/model-picker';
import ModelVisibilitySettingsSection from '../features/model-picker/ui/ModelVisibilitySettingsSection.vue';
import { activateConfiguredProviderModel } from '../orchestration/activateConfiguredProviderModel';
import type { ModelSettingsEntry } from '../definitions/modelSettingsPages';
import { useModelAddition } from '../orchestration/useModelAddition';
import AddModelButton from './AddModelButton.vue';
import ChatProviderConnectionView from './ChatProviderConnectionView.vue';
import ModelSlotSelectRow from './ModelSlotSelectRow.vue';

const props = defineProps<{
  /** 从别处直达添加时由设置壳转交；用户自己翻到这一页时没有。 */
  readonly entry?: ModelSettingsEntry;
}>();

const { settingsMessage } = useSettingsLocalization();
const modelCatalog = useModelCatalogReadModel();
const modelPicker = useModelPickerReadModel();
const addition = useModelAddition(['chat'], () => props.entry);
const connectedSourceId = ref<string | null>(null);

/** 快照还没读到时不算“没有供应商”，避免先闪出添加流程。 */
const hasNoProvider = computed(
  () =>
    modelPicker.snapshot.value !== null &&
    projectModelVisibilitySources(modelPicker.snapshot.value, {
      customModels: settingsMessage('settings.modelPicker.customModels'),
      unassigned: settingsMessage('settings.modelPicker.unassigned.title'),
    }).length === 0
);
const catalogError = computed(
  () => resolveModelCatalogErrorPresentation(modelCatalog.error.value, settingsMessage) ?? ''
);

function showConnectedSource(sourceId: string): void {
  connectedSourceId.value = sourceId;
  addition.finish();
}
</script>
