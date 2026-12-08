<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';

const props = withDefaults(
  defineProps<{
    canAddColumn?: boolean;
    text?: string;
    translate?: GridTranslateFn;
  }>(),
  {
    canAddColumn: false,
    text: undefined,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  addColumn: [anchorEl: HTMLElement | null];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

function handleAddClick(event: MouseEvent): void {
  const anchorEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  emit('addColumn', anchorEl);
}
</script>

<template>
  <div class="base-grid__no-columns-empty" role="status" data-no-columns-empty="true">
    <p class="base-grid__no-columns-empty-text">
      {{
        text ||
        (canAddColumn
          ? tGrid('base.grid.noColumns.hint')
          : tGrid('base.grid.noColumns.hintReadonly'))
      }}
    </p>
    <BaseButton
      v-if="canAddColumn"
      variant="outline"
      size="sm"
      data-empty-add-column="true"
      @click="handleAddClick"
    >
      <template #icon><AddIcon aria-hidden="true" /></template>
      {{ tGrid('base.grid.noColumns.addColumn') }}
    </BaseButton>
  </div>
</template>
