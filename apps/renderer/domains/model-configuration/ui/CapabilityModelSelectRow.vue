<template>
  <ModelSlotSelectRow
    :slot-id="presentation.bindingSlot"
    :select-id="selectId"
    :placeholder-key="presentation.placeholderKey"
    :select-title-key="presentation.selectTitleKey"
    :hint="rowHint"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';
import { useSettingsLocalization } from '@/domains/settings/public';
import { CAPABILITY_MODEL_KINDS } from '../definitions/capabilityModelKinds';
import { useModelPickerReadModel } from '../features/model-picker';
import { projectCapabilityModels } from '../functions/projectCapabilityModels';
import ModelSlotSelectRow from './ModelSlotSelectRow.vue';

/** 某一类非对话模型的“使用的模型”；一个都没添加时直接说明，不另外显示空列表。 */
const props = defineProps<{
  readonly kind: CustomCapabilityModelKind;
  readonly selectId: string;
  /** 已有模型时的说明。 */
  readonly hint?: string;
}>();

const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const presentation = computed(() => CAPABILITY_MODEL_KINDS[props.kind]);
const rowHint = computed(() =>
  modelPicker.snapshot.value &&
  projectCapabilityModels(modelPicker.snapshot.value, props.kind).added.length === 0
    ? settingsMessage(presentation.value.emptyKey)
    : props.hint
);
</script>
