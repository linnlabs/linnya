<script setup lang="ts">
import BaseCardFieldPicker from '../../../shared/ui/BaseCardFieldPicker.vue';
import { CustomSelect, type CustomSelectOption } from '@linnya/renderer-ui';
import { computed } from 'vue';
import type { BaseGridColumn, GridTranslateFn } from '../../grid';
import {
  defaultBoardTranslate,
  formatBoardMessage,
  type BoardMessageKey,
} from '../definitions/boardMessages';
import type { BaseBoardSelectableColumn } from '../definitions/boardTypes';

const props = withDefaults(
  defineProps<{
    groupableColumns: readonly BaseBoardSelectableColumn[];
    activeGroupColumn: BaseBoardSelectableColumn | null;
    allColumns: readonly BaseGridColumn[];
    cardColumns: readonly BaseGridColumn[];
    titleColumnId?: string | null;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultBoardTranslate,
  }
);

const emit = defineEmits<{
  'update:groupColumnId': [columnId: string];
  'update:cardColumnIds': [columnIds: readonly string[]];
}>();

function tBoard(key: BoardMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatBoardMessage(props.translate, key, params);
}

const groupOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.groupableColumns.map(col => ({ value: col.id, text: col.label }))
);
const groupDisplayText = computed(() =>
  props.activeGroupColumn
    ? `${tBoard('base.board.groupByLabel')}：${props.activeGroupColumn.label}`
    : tBoard('base.board.groupByLabel')
);

function handleGroupSelect(value: string | null): void {
  if (value !== null) emit('update:groupColumnId', value);
}
</script>

<template>
  <div class="base-board__config-bar" data-board-config-bar="true">
    <div v-if="groupOptions.length > 0 && activeGroupColumn" class="base-board__group-select">
      <CustomSelect
        :model-value="activeGroupColumn.id"
        :options="groupOptions"
        :display-text="groupDisplayText"
        :trigger-aria-label="groupDisplayText"
        semantic-role="menu"
        variant="minimal"
        :bordered="false"
        :use-portal-to-body="true"
        :enable-keyboard-nav="true"
        :show-selected-checkmark="true"
        min-width="200px"
        options-max-height="320px"
        option-label-overflow="ellipsis"
        :class-names="{ trigger: 'base-board__group-trigger' }"
        data-board-group-select="true"
        @update:model-value="handleGroupSelect"
      />
    </div>

    <BaseCardFieldPicker
      view="board"
      :columns="allColumns"
      :excluded-id="activeGroupColumn?.id"
      :title-column-id="titleColumnId"
      :selected="cardColumns"
      :label="tBoard('base.board.cardFieldsLabel')"
      :count-label="tBoard('base.board.cardFieldsCount', { count: cardColumns.length })"
      @change="emit('update:cardColumnIds', $event)"
    />
  </div>
</template>
