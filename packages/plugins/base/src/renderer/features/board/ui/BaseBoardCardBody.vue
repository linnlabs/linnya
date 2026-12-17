<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { BOARD_CLASSES } from '@linnya/renderer-ui';
import { computed } from 'vue';
import {
  BaseGridCellDisplay,
  formatCardField,
  resolveCellEditorRegistration,
  resolveVisibleCardFields,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridCellEditorRegistration,
  type GridCellEditorRegistry,
  type GridTranslateFn,
} from '../../grid';
import { formatBoardMessage } from '../definitions/boardMessages';
import { formatBoardCardTitle, layoutBoardCardFields } from '../functions/boardCardContent';

/** 卡片里的标题和字段。列里的卡片与拖起的卡片共用，拖起时内容和尺寸不变。 */
const props = defineProps<{
  row: BaseWindowRow | undefined;
  table: BaseGridTableSource;
  titleColumn: BaseGridColumn | null;
  cardColumns: readonly BaseGridColumn[];
  editorRegistry: GridCellEditorRegistry;
  translate: GridTranslateFn;
}>();

const emit = defineEmits<{ openDetail: [] }>();

const title = computed(() => formatBoardCardTitle(props));
const fields = computed(() =>
  resolveVisibleCardFields({
    row: props.row,
    columns: props.cardColumns,
    editorRegistry: props.editorRegistry,
    translate: props.translate,
  })
);
const layout = computed(() => layoutBoardCardFields(fields.value.visible, props.editorRegistry));

function getRegistration(column: BaseGridColumn): GridCellEditorRegistration {
  return resolveCellEditorRegistration(props.editorRegistry, column.type);
}

function isRichDisplay(column: BaseGridColumn): boolean {
  const kind = getRegistration(column).displayKind;
  return kind !== undefined && kind !== 'text' && kind !== 'number';
}
</script>

<template>
  <div :class="[BOARD_CLASSES.cardHead, 'base-board__card-head']">
    <button
      type="button"
      tabindex="-1"
      :class="[BOARD_CLASSES.title, 'base-board__card-title']"
      @click.stop="emit('openDetail')"
    >
      {{ title }}
    </button>
    <slot name="actions" />
  </div>

  <div v-if="row && fields.visible.length > 0" class="base-board__card-fields">
    <div
      v-for="{ column, showLabel } in layout.lines"
      :key="column.id"
      class="base-board__card-field"
      :data-board-card-field="column.id"
      :data-linnya-tooltip="showLabel ? undefined : column.label"
    >
      <span v-if="showLabel" class="base-board__card-field-label">{{ column.label }}</span>
      <span class="base-board__card-field-value">
        <BaseGridCellDisplay
          v-if="isRichDisplay(column)"
          :column="column"
          :registration="getRegistration(column)"
          :value="row.cells[column.id]"
          :presentation="row.presentation?.[column.id]"
          readonly
          :resolve-asset-url="table.resolveAssetUrl"
          :open-external-url="table.openExternalUrl"
          :translate="translate"
        />
        <template v-else>{{ formatCardField(row, column, getRegistration(column), translate) }}</template>
      </span>
    </div>
    <div v-if="layout.tags.length > 0" :class="[BOARD_CLASSES.tags, 'base-board__card-tags']">
      <span
        v-for="column in layout.tags"
        :key="column.id"
        class="base-board__card-tag"
        :data-board-card-field="column.id"
        :data-linnya-tooltip="column.label"
      >
        <BaseGridCellDisplay
          :column="column"
          :registration="getRegistration(column)"
          :value="row.cells[column.id]"
          :presentation="row.presentation?.[column.id]"
          readonly
          :resolve-asset-url="table.resolveAssetUrl"
          :open-external-url="table.openExternalUrl"
          :translate="translate"
        />
      </span>
    </div>
    <div v-if="fields.omittedCount > 0" class="base-board__card-more" data-board-card-more="true">
      {{ formatBoardMessage(translate, 'base.board.moreFields', { count: fields.omittedCount }) }}
    </div>
  </div>
</template>
