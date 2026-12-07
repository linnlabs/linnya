<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { RefreshIcon } from '@linnya/renderer-ui/icons';
import type { BaseWindowRow } from '@plugin/base/shared';
import { computed, shallowRef } from 'vue';
import {
  BaseGridCellDisplay,
  BaseGridCellEditor,
  formatCellSourceSummary,
  formatGenerationMessage,
  resolveCellEditorRegistration,
  resolveGridText,
  shouldUseMultilineEditor,
  type BaseGridTableSource,
  type GridCellEditorRegistry,
  type GridEditCommitReason,
  type GridEditSession,
  type GridTranslateFn,
} from '../../grid';
import {
  defaultRecordDetailTranslate,
  formatRecordDetailMessage,
} from '../definitions/recordDetailMessages';
import type { BaseRecordDetailFieldEntry } from '../definitions/recordDetailTypes';

const props = withDefaults(
  defineProps<{
    entry: BaseRecordDetailFieldEntry;
    record: BaseWindowRow;
    table: BaseGridTableSource;
    editorRegistry: GridCellEditorRegistry;
    editSession: GridEditSession | null;
    expanded?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    expanded: false,
    translate: defaultRecordDetailTranslate,
  }
);

const emit = defineEmits<{
  activate: [anchorEl: HTMLElement];
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
  blurOutside: [event: FocusEvent];
  regenerateField: [columnId: string];
}>();

const registration = computed(() =>
  resolveCellEditorRegistration(props.editorRegistry, props.entry.column.type)
);

const isEditable = computed(
  () => registration.value.editable && !props.entry.column.readonly
);

const isInlineEditing = computed(
  () =>
    Boolean(
      props.editSession &&
        props.editSession.interactionMode === 'inline-text' &&
        props.editSession.rowId === props.record.rowId &&
        props.editSession.columnId === props.entry.column.id
    )
);

const isRichDisplay = computed(() => {
  const kind = registration.value.displayKind;
  return kind !== undefined && kind !== 'text' && kind !== 'number';
});

const rawValue = computed(() => props.record.cells[props.entry.column.id]);
const presentationText = computed(
  () => props.record.presentation?.[props.entry.column.id]?.text
);

const formattedPlain = computed(() =>
  registration.value.formatDisplay(rawValue.value, {
    column: props.entry.column,
    presentationText: presentationText.value,
    translate: props.translate,
  })
);

const sourceSummary = computed(() =>
  formatCellSourceSummary(props.record.sources?.[props.entry.column.id], props.translate)
);

const isHovered = shallowRef(false);
const isFocused = shallowRef(false);
const showSourcePill = computed(
  () => Boolean(sourceSummary.value && (isHovered.value || isFocused.value) && !isInlineEditing.value)
);

function onFieldFocusOut(event: FocusEvent): void {
  const host = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
  if (host && next && host.contains(next)) return;
  isFocused.value = false;
}

const isWideField = computed<boolean>(() => {
  const col = props.entry.column;
  if (col.type === 'image') return true;
  if (col.type === 'text') {
    const colMultiline = col.settings?.multiline ?? col.multiline;
    return (
      colMultiline === true ||
      formattedPlain.value.length >= 48 ||
      formattedPlain.value.includes('\n')
    );
  }
  return false;
});

const editErrorMessage = computed(() => {
  const raw = props.editSession?.errorMessage;
  return raw ? resolveGridText(props.translate, raw) : null;
});

function onActivateClick(event: MouseEvent): void {
  if (!isEditable.value || isInlineEditing.value) return;
  const target = event.target;
  // 网址链接与图片大图预览按钮由自身处理点击，不切进编辑态。
  if (
    target instanceof Element &&
    target.closest('a[data-cell-link="true"], [data-image-preview-trigger="true"]')
  ) {
    return;
  }
  const host = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (host) emit('activate', host);
}

function onActivateKeydown(event: KeyboardEvent): void {
  if (!isEditable.value || isInlineEditing.value) return;
  if (event.key === 'Enter' || (event.key === ' ' && props.entry.column.type === 'checkbox')) {
    event.preventDefault();
    const host = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    if (host) emit('activate', host);
  }
}
</script>

<template>
  <div
    class="base-record-detail__field"
    :class="{ 'base-record-detail__field--wide': isWideField }"
    :data-detail-field-id="entry.column.id"
    :data-detail-field-hidden="entry.hidden ? 'true' : undefined"
    :data-detail-field-wide="isWideField ? 'true' : undefined"
    @mouseenter="isHovered = true"
    @mouseleave="isHovered = false"
    @focusin="isFocused = true"
    @focusout="onFieldFocusOut"
  >
    <div class="base-record-detail__field-key">
      <span class="base-record-detail__field-name">{{ entry.column.label }}</span>
      <span
        v-if="entry.hidden"
        class="base-record-detail__hidden-tag"
        data-detail-hidden-tag="true"
      >
        {{ formatRecordDetailMessage(translate, 'base.detail.hiddenColumnTag') }}
      </span>
    </div>

    <div
      class="base-record-detail__field-value"
      :class="{
        'base-record-detail__field-value--editable': isEditable,
        'base-record-detail__field-value--editing': isInlineEditing,
      }"
      :tabindex="isEditable && !isInlineEditing ? 0 : undefined"
      :role="isEditable && !isInlineEditing ? 'button' : undefined"
      :aria-label="isEditable && !isInlineEditing ? entry.column.label : undefined"
      :data-detail-value-trigger="entry.column.id"
      @click="onActivateClick"
      @keydown="onActivateKeydown"
    >
      <BaseGridCellEditor
        v-if="editSession && isInlineEditing"
        :draft="editSession.draft"
        :input-mode="registration.inputMode"
        :align="registration.align"
        :error-message="editErrorMessage"
        :conflict="editSession.conflict"
        :submitting="editSession.submitting"
        :field-label="entry.column.label"
        :multiline="
          shouldUseMultilineEditor({
            registration,
            columnMultiline: entry.column.settings?.multiline ?? entry.column.multiline,
            rowHeight: 56,
            draft: editSession.draft,
          })
        "
        :row-height="56"
        :max-editor-height="expanded ? 320 : 200"
        :translate="translate"
        @update:draft="emit('update:draft', $event)"
        @commit="emit('commit', $event)"
        @cancel="emit('cancel')"
        @resolve-conflict-use-mine="emit('resolveConflictUseMine')"
        @resolve-conflict-use-latest="emit('resolveConflictUseLatest')"
        @blur-outside="emit('blurOutside', $event)"
      />
      <BaseGridCellDisplay
        v-else-if="isRichDisplay"
        :column="entry.column"
        :registration="registration"
        :value="rawValue"
        :presentation-text="presentationText"
        :readonly="Boolean(entry.column.readonly)"
        :resolve-asset-url="table.resolveAssetUrl"
        :open-external-url="table.openExternalUrl"
        :translate="translate"
      />
      <span
        v-else-if="formattedPlain"
        class="base-record-detail__field-plain"
        :class="{ 'base-record-detail__field-plain--numeric': registration.numeric }"
      >
        {{ formattedPlain }}
      </span>
      <span v-else class="base-record-detail__field-empty">
        {{ formatRecordDetailMessage(translate, 'base.detail.emptyFieldValue') }}
      </span>
      <span
        v-if="showSourcePill && entry.column.generation && table.source.generation"
        class="base-record-detail__field-actions"
      >
        <IconButton
          size="xs"
          variant="ghost"
          :label="formatGenerationMessage(translate, 'base.grid.generation.cellRegenerateAria')"
          :data-detail-regenerate="entry.column.id"
          @click.stop="emit('regenerateField', entry.column.id)"
        >
          <RefreshIcon />
        </IconButton>
      </span>
      <span
        v-else-if="showSourcePill && sourceSummary"
        class="base-record-detail__source-pill"
        :class="`base-record-detail__source-pill--${sourceSummary.kind}`"
        data-detail-field-source="true"
        :data-detail-source-kind="sourceSummary.kind"
        :data-linnya-tooltip="sourceSummary.detailText"
        :aria-label="sourceSummary.detailText"
      >
        {{ sourceSummary.shortLabel }}
      </span>
    </div>
  </div>
</template>
