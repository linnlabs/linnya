<script setup lang="ts">
import { computed } from 'vue';
import { CustomCheckbox, DropdownPanel, ToolbarButton } from '@linnya/renderer-ui';
import { OptionsIcon } from '@linnya/renderer-ui/icons';
import type { BaseGridColumn } from '../../features/grid';
import { useCardFieldPicker } from '../orchestration/useCardFieldPicker';

const props = defineProps<{
  view: 'board' | 'gallery';
  columns: readonly BaseGridColumn[];
  excludedId?: string;
  selected: readonly BaseGridColumn[];
  label: string;
  countLabel: string;
}>();
const emit = defineEmits<{ change: [ids: readonly string[]] }>();

// 已有探针按视图找到触发器和传送到 body 的字段面板。
const triggerAttribute = computed(() => 'data-' + props.view + '-fields-trigger');
const popoverAttribute = computed(() => 'data-' + props.view + '-fields-popover');
const toggleAttribute = computed(() => 'data-' + props.view + '-field-toggle');
const {
  configurableColumns,
  selectedCardIds,
  fieldsOpen,
  fieldsPanelRef,
  fieldsPanelStyle,
  toggleFieldsPopover,
  toggleCardColumn,
} = useCardFieldPicker(
  () => props.columns,
  () => props.excludedId,
  () => props.selected,
  ids => emit('change', ids)
);
</script>

<template>
  <div v-if="configurableColumns.length > 0" class="base-card-fields">
    <ToolbarButton
      :active="fieldsOpen"
      :label="label"
      :[triggerAttribute]="true"
      @click="toggleFieldsPopover"
    >
      <OptionsIcon class="base-card-fields__icon" />
      <span class="base-card-fields__text">
        {{ countLabel }}
      </span>
    </ToolbarButton>

    <Teleport to="body">
      <DropdownPanel
        v-if="fieldsOpen"
        ref="fieldsPanelRef"
        :show="true"
        direction="down"
        class="base-card-fields__popover"
        :style="fieldsPanelStyle"
        :[popoverAttribute]="true"
      >
        <div
          v-for="col in configurableColumns"
          :key="col.id"
          class="base-card-fields__toggle"
          :[toggleAttribute]="col.id"
          @click="toggleCardColumn(col.id)"
        >
          <CustomCheckbox :model-value="selectedCardIds.has(col.id)" />
          <span>{{ col.label }}</span>
        </div>
      </DropdownPanel>
    </Teleport>
  </div>
</template>
