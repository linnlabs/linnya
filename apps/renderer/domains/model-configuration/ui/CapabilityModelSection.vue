<template>
  <SettingsSection :title="settingsMessage(presentation.labelKey)">
    <template #actions>
      <AddModelButton
        :label="settingsMessage(presentation.addKey)"
        @click="emit('add', kind)"
      />
    </template>
    <CapabilityModelSelectRow
      :kind="kind"
      :select-id="selectId"
      :hint="hint"
    />
    <SettingsRow
      v-if="hasEntries"
      :label="settingsMessage('settings.models.added')"
    >
      <AddedCapabilityModelList :kind="kind" />
    </SettingsRow>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';
import { SettingsRow, SettingsSection, useSettingsLocalization } from '@/domains/settings/public';
import { CAPABILITY_MODEL_KINDS } from '../definitions/capabilityModelKinds';
import { useModelPickerReadModel } from '../features/model-picker';
import {
  hasCapabilityModelEntries,
  projectCapabilityModels,
} from '../functions/projectCapabilityModels';
import AddedCapabilityModelList from './AddedCapabilityModelList.vue';
import AddModelButton from './AddModelButton.vue';
import CapabilityModelSelectRow from './CapabilityModelSelectRow.vue';

/** 同一页里有多类模型时，每类一节：选用、已添加和添加按钮在一起。 */
const props = defineProps<{
  readonly kind: CustomCapabilityModelKind;
  readonly selectId: string;
  readonly hint?: string;
}>();
const emit = defineEmits<{ add: [kind: CustomCapabilityModelKind] }>();

const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const presentation = computed(() => CAPABILITY_MODEL_KINDS[props.kind]);
const hasEntries = computed(() =>
  hasCapabilityModelEntries(projectCapabilityModels(modelPicker.snapshot.value, props.kind))
);
</script>
