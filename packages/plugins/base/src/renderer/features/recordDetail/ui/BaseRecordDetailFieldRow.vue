<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { RefreshIcon } from '@linnya/renderer-ui/icons';
import type { BaseWindowRow } from '@plugin/base/shared';
import { computed } from 'vue';
import { useAgentReviewMarker } from '../../agentReview';
import {
  BaseGridCellDisplay,
  BaseGridCellEditor,
  BaseGridCellSourceBadge,
  BaseGridColumnTypeIcon,
  columnKindOf,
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
import { isDetailFieldEmpty, isDetailFieldWide } from '../functions/recordDetailFields';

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
  /** press 是鼠标点中的元素和连续第几下，评分的星这类可直接取值的部件按它写值。键盘激活不带。 */
  activate: [anchorEl: HTMLElement, press?: { readonly target: Element; readonly clickCount: number }];
  opened: [columnId: string];
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
  blurOutside: [event: FocusEvent];
  openConflictRecord: [];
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
const presentation = computed(() => props.record.presentation?.[props.entry.column.id]);

const formattedPlain = computed(() =>
  registration.value.formatDisplay(rawValue.value, {
    column: props.entry.column,
    presentationText: presentation.value?.text,
    translate: props.translate,
  })
);

const isEmpty = computed(() => isDetailFieldEmpty(props.entry.column.type, formattedPlain.value));

// 空值只有一行“未填写”，不必名在上、值在下占整宽（例如没放图的图片列）。
const isWideField = computed(
  () => !isEmpty.value && isDetailFieldWide(props.entry.column, formattedPlain.value)
);

const reviewMarker = useAgentReviewMarker();
const writtenAt = computed(() => isInlineEditing.value
  ? undefined
  : reviewMarker(props.record.rowId, props.entry.column.id)
);
const sourceDescriptionId = computed(() =>
  writtenAt.value !== undefined
    ? `base-detail-src-${props.record.rowId}-${props.entry.column.id}`
    : undefined
);

const canRegenerate = computed(() =>
  Boolean(props.entry.column.generation && props.table.source.generation)
);

const editErrorMessage = computed(() => {
  const raw = props.editSession?.errorMessage;
  return raw ? resolveGridText(props.translate, raw) : null;
});

function onActivateClick(event: MouseEvent): void {
  emit('opened', props.entry.column.id);
  if (!isEditable.value || isInlineEditing.value) return;
  const target = event.target;
  // 网址链接、图片大图预览按钮、文件的打开 / 更多 / 确认由自身处理点击，不切进编辑态。
  if (
    target instanceof Element &&
    target.closest(
      'a[data-cell-link="true"], [data-image-preview-trigger="true"], [data-file-link-action], [data-file-link-confirm="true"], [data-file-link-chip="true"]:not([data-file-links-trigger])'
    )
  ) {
    return;
  }
  const host = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (host)
    emit(
      'activate',
      host,
      target instanceof Element ? { target, clickCount: event.detail } : undefined
    );
}

function onActivateKeydown(event: KeyboardEvent): void {
  if (!isEditable.value || isInlineEditing.value) return;
  if (event.key === 'Enter' || (event.key === ' ' && props.entry.column.type === 'checkbox')) {
    event.preventDefault();
    emit('opened', props.entry.column.id);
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
  >
    <div class="base-record-detail__field-key">
      <BaseGridColumnTypeIcon :type="columnKindOf(entry.column)" class="base-record-detail__field-icon" />
      <span class="base-record-detail__field-name">{{ entry.column.label }}</span>
      <!-- 重新生成放在字段名一行，悬停或键盘聚焦该字段时出现，不压在值上。 -->
      <IconButton
        v-if="canRegenerate"
        size="xs"
        variant="ghost"
        class="base-record-detail__field-regenerate"
        :label="formatGenerationMessage(translate, 'base.grid.generation.cellRegenerateAria')"
        :data-detail-regenerate="entry.column.id"
        @click.stop="emit('regenerateField', entry.column.id)"
      >
        <RefreshIcon />
      </IconButton>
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
      :aria-describedby="sourceDescriptionId"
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
        :has-unique-conflict="Boolean(editSession.uniqueConflict)"
        :submitting="editSession.submitting"
        :field-label="entry.column.label"
        :multiline="
          shouldUseMultilineEditor({
            registration,
            columnMultiline: entry.column.settings?.multiline,
            rowHeight: 56,
            draft: editSession.draft,
          })
        "
        layout="in-flow"
        :max-editor-height="expanded ? 320 : 200"
        :translate="translate"
        @update:draft="emit('update:draft', $event)"
        @commit="emit('commit', $event)"
        @cancel="emit('cancel')"
        @resolve-conflict-use-mine="emit('resolveConflictUseMine')"
        @resolve-conflict-use-latest="emit('resolveConflictUseLatest')"
        @blur-outside="emit('blurOutside', $event)"
        @open-conflict-record="emit('openConflictRecord')"
      />
      <span
        v-else-if="isEmpty"
        class="base-record-detail__field-empty"
        data-detail-field-empty="true"
      >
        {{ formatRecordDetailMessage(translate, 'base.detail.emptyFieldValue') }}
      </span>
      <BaseGridCellDisplay
        v-else-if="isRichDisplay"
        :column="entry.column"
        :registration="registration"
        :value="rawValue"
        :presentation="presentation"
        :readonly="Boolean(entry.column.readonly)"
        :wrap-chips="true"
        :record="record"
        :resolve-asset-url="table.resolveAssetUrl"
        :open-external-url="table.openExternalUrl"
        :translate="translate"
      />
      <span
        v-else
        class="base-record-detail__field-plain"
        :class="{ 'base-record-detail__field-plain--numeric': registration.numeric }"
      >
        {{ formattedPlain }}
      </span>
      <BaseGridCellSourceBadge
        v-if="writtenAt !== undefined"
        :written-at="writtenAt"
        :description-id="sourceDescriptionId"
        :translate="translate"
      />
    </div>
  </div>
</template>
