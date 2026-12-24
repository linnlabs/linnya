<script setup lang="ts">
import { computed } from 'vue';
import { CustomCheckbox, PopoverList, PopoverRow, ToolbarButton } from '@linnya/renderer-ui';
import { OptionsIcon } from '@linnya/renderer-ui/icons';
import type { BaseGridColumn } from '../../features/grid';
import { useCardFieldPicker } from '../orchestration/useCardFieldPicker';
import BaseToolbarPanel from './BaseToolbarPanel.vue';

const props = defineProps<{
  view: 'board' | 'gallery';
  columns: readonly BaseGridColumn[];
  excludedId?: string;
  titleColumnId: string | null;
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
  fieldsTriggerEl,
  fieldsPanelRef,
  toggleFieldsPopover,
  toggleCardColumn,
} = useCardFieldPicker(
  () => props.columns,
  () => props.excludedId,
  () => props.selected,
  ids => emit('change', ids),
  () => props.titleColumnId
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

    <BaseToolbarPanel
      v-if="fieldsOpen && fieldsTriggerEl"
      ref="fieldsPanelRef"
      :anchor-el="fieldsTriggerEl"
      class="base-card-fields__popover"
      :[popoverAttribute]="true"
    >
      <PopoverList>
        <PopoverRow
          v-for="col in configurableColumns"
          :key="col.id"
          as="div"
          :label="col.label"
          :[toggleAttribute]="col.id"
          @click="toggleCardColumn(col.id)"
        >
          <template #leading>
            <CustomCheckbox :model-value="selectedCardIds.has(col.id)" />
          </template>
        </PopoverRow>
      </PopoverList>
    </BaseToolbarPanel>
  </div>
</template>
