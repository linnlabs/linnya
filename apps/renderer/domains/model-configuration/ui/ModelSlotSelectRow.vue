<template>
  <SettingsRow
    :label="label ?? settingsMessage('settings.models.inUse')"
    :label-for="selectId"
    :hint="selection.options.value.length === 0 && emptyHint ? emptyHint : hint"
  >
    <CustomSelect
      :id="selectId"
      :model-value="selection.value.value"
      :options="selection.options.value"
      :placeholder="settingsMessage(placeholderKey)"
      :title="settingsMessage(selectTitleKey)"
      :disabled="modelCatalog.activeOperation.value !== null || selection.options.value.length === 0"
      font-size="14px"
      @update:model-value="selection.select($event)"
    />
  </SettingsRow>
</template>

<script setup lang="ts">
import { CustomSelect } from '@linnya/renderer-ui';
import {
  SettingsRow,
  useSettingsLocalization,
  type SettingsMessageKey,
} from '@/domains/settings/public';
import { useModelCatalogReadModel } from '../features/model-catalog';
import type { ModelBindingSlot } from '../features/purpose-model-bindings';
import { useModelSlotSelection } from '../orchestration/useModelSlotSelection';

/** 选择某个用途使用的模型。没有可选模型时停用，由 emptyHint 说明原因。 */
const props = defineProps<{
  readonly slotId: ModelBindingSlot;
  readonly selectId: string;
  readonly placeholderKey: SettingsMessageKey;
  readonly selectTitleKey: SettingsMessageKey;
  /** 默认“使用的模型”。 */
  readonly label?: string;
  readonly hint?: string;
  /** 没有可选模型时代替 hint 的说明。 */
  readonly emptyHint?: string;
}>();

const { settingsMessage } = useSettingsLocalization();
const modelCatalog = useModelCatalogReadModel();
const selection = useModelSlotSelection(props.slotId, settingsMessage);
</script>
