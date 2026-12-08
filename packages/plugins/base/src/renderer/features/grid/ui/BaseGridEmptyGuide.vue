<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { AddIcon, PasteIcon, UploadIcon } from '@linnya/renderer-ui/icons';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';

const props = withDefaults(
  defineProps<{
    hasActiveFilter?: boolean;
    canClearFilter?: boolean;
    canAddRow?: boolean;
    canPaste?: boolean;
    showImportCsv?: boolean;
    hintMessage?: string | null;
    translate?: GridTranslateFn;
  }>(),
  {
    hasActiveFilter: false,
    canClearFilter: true,
    canAddRow: true,
    canPaste: true,
    showImportCsv: true,
    hintMessage: null,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  addRow: [];
  pasteTable: [];
  importCsv: [];
  clearFilter: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
</script>

<template>
  <div
    class="base-grid__empty-guide"
    role="status"
    :data-grid-empty-guide="hasActiveFilter ? 'filtered' : 'empty'"
  >
    <template v-if="hasActiveFilter">
      <p class="base-grid__empty-guide-title">
        {{ tGrid('base.grid.emptyGuide.filteredTitle') }}
      </p>
      <p class="base-grid__empty-guide-desc">
        {{ tGrid('base.grid.emptyGuide.filteredDescription') }}
      </p>
      <div v-if="canClearFilter" class="base-grid__empty-guide-actions">
        <BaseButton
          size="sm"
          variant="outline"
          data-empty-clear-filter="true"
          @click="emit('clearFilter')"
        >
          {{ tGrid('base.grid.emptyGuide.clearFilter') }}
        </BaseButton>
      </div>
    </template>

    <template v-else>
      <p class="base-grid__empty-guide-title">
        {{ tGrid('base.grid.emptyGuide.title') }}
      </p>
      <p class="base-grid__empty-guide-desc">
        {{ tGrid('base.grid.emptyGuide.description') }}
      </p>
      <div class="base-grid__empty-guide-actions">
        <BaseButton
          v-if="canAddRow"
          size="sm"
          variant="primary"
          data-empty-guide-action="add-row"
          @click="emit('addRow')"
        >
          <template #icon><AddIcon aria-hidden="true" /></template>
          {{ tGrid('base.grid.emptyGuide.addRow') }}
        </BaseButton>
        <BaseButton
          v-if="canPaste"
          size="sm"
          variant="secondary"
          data-empty-guide-action="paste-table"
          @click="emit('pasteTable')"
        >
          <template #icon><PasteIcon aria-hidden="true" /></template>
          {{ tGrid('base.grid.emptyGuide.pasteTable') }}
        </BaseButton>
        <BaseButton
          v-if="showImportCsv"
          size="sm"
          variant="secondary"
          data-empty-guide-action="import-csv"
          @click="emit('importCsv')"
        >
          <template #icon><UploadIcon aria-hidden="true" /></template>
          {{ tGrid('base.grid.emptyGuide.importCsv') }}
        </BaseButton>
      </div>
      <p v-if="hintMessage" class="base-grid__empty-guide-hint" data-empty-guide-hint="true">
        {{ hintMessage }}
      </p>
    </template>
  </div>
</template>
