<template>
  <SettingsPage
    :title="settingsMessage(presentation.addKey)"
    :back-label="settingsMessage(parentTitleKey)"
    @back="emit('finished')"
  >
    <SettingsSection>
      <CustomCapabilityModelRegistrationForm
        :key="kind"
        :model-kind="kind"
        :refresh-model-catalog="refreshModelCatalogAfterRegistration"
        :resolve-provider-name="resolveProviderName"
        @saved="emit('finished')"
      />
    </SettingsSection>
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type {
  CustomCapabilityApiFormat,
  CustomCapabilityModelKind,
} from '@app/schemas/custom-api-onboarding';
import {
  SettingsPage,
  SettingsSection,
  useSettingsLocalization,
  type SettingsMessageKey,
} from '@/domains/settings/public';
import { CAPABILITY_MODEL_KINDS } from '../definitions/capabilityModelKinds';
import {
  CustomCapabilityModelRegistrationForm,
  suggestCapabilityProviderName,
} from '../features/custom-model-registration';
import { useModelPickerReadModel } from '../features/model-picker';
import { refreshModelCatalogAfterRegistration } from '../orchestration/refreshModelCatalogAfterRegistration';
import './modelRegistrationForm.css';

/** 图片、嵌入等模型的添加表单；与列表是同一页的两个状态，保存后回到列表。 */
const props = defineProps<{
  readonly kind: CustomCapabilityModelKind;
  readonly parentTitleKey: SettingsMessageKey;
}>();
const emit = defineEmits<{
  /** 返回列表：用户点了返回，或模型已经添加完成。 */
  finished: [];
}>();

const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const presentation = computed(() => CAPABILITY_MODEL_KINDS[props.kind]);

function resolveProviderName(baseUrl: string, apiFormat: CustomCapabilityApiFormat): string {
  return suggestCapabilityProviderName({
    baseUrl,
    apiFormat,
    kindLabel: settingsMessage(presentation.value.labelKey),
    groups: modelPicker.snapshot.value?.custom_providers ?? [],
  });
}
</script>
