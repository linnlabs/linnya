<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  CustomCheckbox,
  CustomSelect,
  CustomTextInput,
  CustomTextarea,
  Modal,
  SimpleDatePicker,
  Switch,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { errorToString } from '@linnya/foundation';
import { computed, shallowRef, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type {
  BaseGridAssigneeCandidate,
  BaseGridColumn,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import {
  formatCalendarDateFromDate,
  parseNumberCellInput,
} from '../functions/cellValueParsing';
import {
  BATCH_SET_COLUMN_CHUNK_SIZE,
  REGISTRATION_DRAFT_COLUMN_TYPES,
  listBatchEditableColumns,
} from '../functions/gridBatchSetValues';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
} from '../functions/cellEditorRegistrations';

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns: readonly BaseGridColumn[];
    selectedCount: number;
    submitting?: boolean;
    errorMessage?: string | null;
    translate?: GridTranslateFn;
  }>(),
  {
    submitting: false,
    errorMessage: null,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  submit: [payload: { readonly columnId: string; readonly value: JsonValue }];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const editableColumns = computed(() => listBatchEditableColumns(props.columns));
const selectedColumnId = shallowRef<string>(editableColumns.value[0]?.id ?? '');
const clearValue = shallowRef(false);
const textDraft = shallowRef('');
const registrationDraft = shallowRef('');
const numberDraft = shallowRef('');
const dateDraft = shallowRef<Date | null>(null);
const checkboxDraft = shallowRef(true);
const singleOptionDraft = shallowRef('');
const multiOptionDraft = shallowRef<readonly string[]>([]);
const assigneeDraftKey = shallowRef('');
const assigneeCandidates = shallowRef<readonly BaseGridAssigneeCandidate[]>([]);
const assigneeLoading = shallowRef(false);
/** 负责人候选读取失败的原因，显示在选择框里，不说成“没有可选负责人”。 */
const assigneeLoadError = shallowRef<string | null>(null);
const localError = shallowRef<string | null>(null);

const activeColumn = computed<BaseGridColumn | null>(
  () => editableColumns.value.find(c => c.id === selectedColumnId.value) ?? editableColumns.value[0] ?? null
);

const columnSelectOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  editableColumns.value.map(col => ({
    value: col.id,
    text: col.label,
  }))
);

const optionItems = computed<readonly { readonly id: string; readonly name: string }[]>(() => {
  const col = activeColumn.value;
  if (!col) return [];
  return (col.options ?? [])
    .filter((opt): opt is typeof opt & { readonly id: string } => typeof opt.id === 'string' && opt.id.length > 0)
    .map(opt => ({ id: opt.id, name: opt.name }));
});

const singleSelectOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  optionItems.value.map(opt => ({
    value: opt.id,
    text: opt.name,
  }))
);

function serializeActorKey(actor: BaseGridAssigneeCandidate['actor']): string {
  return actor.kind === 'external' ? 'external' : `${actor.kind}:${actor.id}`;
}

const assigneeSelectOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  assigneeCandidates.value.map(item => ({
    value: serializeActorKey(item.actor),
    text: item.label,
  }))
);

const chunkCount = computed(() =>
  Math.ceil(Math.max(0, props.selectedCount) / BATCH_SET_COLUMN_CHUNK_SIZE)
);

const showChunkNotice = computed(() => props.table.source.taskStatusId !== selectedColumnId.value && props.selectedCount > BATCH_SET_COLUMN_CHUNK_SIZE);

const canClearActiveColumn = computed(() => {
  const col = activeColumn.value;
  return Boolean(col && col.type !== 'checkbox');
});

function resetDraftForColumn(col: BaseGridColumn | null): void {
  clearValue.value = false;
  localError.value = null;
  textDraft.value = '';
  numberDraft.value = '';
  dateDraft.value = null;
  checkboxDraft.value = true;
  singleOptionDraft.value = col?.options?.find(o => o.id)?.id ?? '';
  multiOptionDraft.value = [];
  assigneeDraftKey.value = '';
}

watch(
  activeColumn,
  col => {
    resetDraftForColumn(col);
    if (col?.type === 'assignee' && props.table.listAssigneeCandidates) {
      assigneeLoading.value = true;
      assigneeLoadError.value = null;
      void props.table
        .listAssigneeCandidates(props.table.containerId)
        .then(list => {
          assigneeCandidates.value = list;
          if (list.length > 0 && !assigneeDraftKey.value) {
            assigneeDraftKey.value = serializeActorKey(list[0].actor);
          }
        })
        .catch((error: unknown) => {
          assigneeCandidates.value = [];
          assigneeLoadError.value = tGrid('base.grid.assignee.loadFailed', {
            reason: errorToString(error),
          });
        })
        .finally(() => {
          assigneeLoading.value = false;
        });
    }
  },
  { immediate: true }
);

function toggleMultiOption(optionId: string, checked: boolean): void {
  const current = multiOptionDraft.value;
  if (checked) {
    if (!current.includes(optionId)) {
      multiOptionDraft.value = [...current, optionId];
    }
  } else {
    multiOptionDraft.value = current.filter(id => id !== optionId);
  }
}

const effectiveError = computed(() => localError.value ?? props.errorMessage ?? null);

function handleSubmit(): void {
  const col = activeColumn.value;
  if (!col || props.submitting) return;
  localError.value = null;

  if (canClearActiveColumn.value && clearValue.value) {
    emit('submit', { columnId: col.id, value: null });
    return;
  }

  let resolvedValue: JsonValue = null;
  switch (col.type) {
    case 'text':
      resolvedValue = textDraft.value.length > 0 ? textDraft.value : null;
      break;
    case 'number': {
      const parsed = parseNumberCellInput(numberDraft.value, { column: col });
      if (!parsed.ok) {
        localError.value = formatGridMessage(props.translate, 'base.grid.batch.editInvalidNumber');
        return;
      }
      resolvedValue = parsed.value;
      break;
    }
    case 'date':
      resolvedValue = dateDraft.value ? formatCalendarDateFromDate(dateDraft.value) : null;
      break;
    case 'checkbox':
      resolvedValue = checkboxDraft.value;
      break;
    case 'select':
    case 'status':
      resolvedValue = singleOptionDraft.value.length > 0 ? singleOptionDraft.value : null;
      break;
    case 'multi_select':
      resolvedValue = multiOptionDraft.value.length > 0 ? [...multiOptionDraft.value] : null;
      break;
    case 'assignee': {
      const hit = assigneeCandidates.value.find(
        item => serializeActorKey(item.actor) === assigneeDraftKey.value
      );
      resolvedValue = hit ? (hit.actor as unknown as JsonValue) : null;
      break;
    }
    default: {
      if (!REGISTRATION_DRAFT_COLUMN_TYPES.includes(col.type)) return;
      const parsed = resolveCellEditorRegistration(
        DEFAULT_GRID_CELL_EDITOR_REGISTRY,
        col.type
      ).parseDraft(registrationDraft.value, { column: col, translate: props.translate });
      if (!parsed.ok) {
        localError.value = resolveGridText(props.translate, parsed.message);
        return;
      }
      resolvedValue = parsed.value;
    }
  }

  emit('submit', { columnId: col.id, value: resolvedValue });
}
</script>

<template>
  <Modal
    :is-visible="true"
    :title="tGrid('base.grid.batch.editTitle', { count: selectedCount })"
    width="440px"
    @close="emit('close')"
  >
    <div class="base-grid__dialog-body" data-batch-edit-dialog="true">
      <p
        v-if="showChunkNotice"
        class="base-grid__batch-edit-chunk-notice"
        data-batch-edit-chunk-notice="true"
      >
        {{
          tGrid('base.grid.batch.editChunkNotice', {
            count: selectedCount,
            limit: BATCH_SET_COLUMN_CHUNK_SIZE,
            chunks: chunkCount,
          })
        }}
      </p>

      <label class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.batch.editColumnLabel') }}
        </span>
        <CustomSelect
          :model-value="selectedColumnId"
          :options="columnSelectOptions"
          :disabled="submitting"
          use-portal-to-body
          data-batch-edit-column="true"
          @update:model-value="val => (selectedColumnId = String(val))"
        />
      </label>

      <div v-if="activeColumn" class="base-grid__dialog-field">
        <div class="base-grid__batch-edit-value-head">
          <span class="base-grid__dialog-field-label">
            {{ tGrid('base.grid.batch.editValueLabel') }}
          </span>
          <CustomCheckbox
            v-if="canClearActiveColumn"
            :model-value="clearValue"
            :disabled="submitting"
            data-batch-edit-clear="true"
            @update:model-value="val => (clearValue = Boolean(val))"
          >
            {{ tGrid('base.grid.batch.editClearToggle') }}
          </CustomCheckbox>
        </div>

        <template v-if="!clearValue">
          <CustomTextarea
            control-class="base-table-text-control"
            v-if="activeColumn.type === 'text' && activeColumn.settings?.multiline === true"
            :model-value="textDraft"
            :placeholder="tGrid('base.grid.batch.editTextPlaceholder')"
            :disabled="submitting"
            :rows="3"
            data-batch-edit-input="text"
            @update:model-value="val => (textDraft = val)"
          />
          <CustomTextInput
            control-class="base-table-text-control"
            v-else-if="activeColumn.type === 'text'"
            :model-value="textDraft"
            :placeholder="tGrid('base.grid.batch.editTextPlaceholder')"
            :disabled="submitting"
            data-batch-edit-input="text"
            @update:model-value="val => (textDraft = val)"
          />

          <CustomTextInput

            control-class="base-table-text-control"
            v-else-if="activeColumn.type === 'number'"
            :model-value="numberDraft"
            :placeholder="tGrid('base.grid.batch.editNumberPlaceholder')"
            :disabled="submitting"
            data-batch-edit-input="number"
            @update:model-value="
              val => {
                numberDraft = val;
                localError = null;
              }
            "
          />

          <SimpleDatePicker
            v-else-if="activeColumn.type === 'date'"
            :model-value="dateDraft"
            data-batch-edit-input="date"
            @update:model-value="val => (dateDraft = val)"
          />

          <div
            v-else-if="activeColumn.type === 'checkbox'"
            class="base-grid__format-switch-row"
            data-batch-edit-input="checkbox"
          >
            <span class="base-grid__dialog-hint">
              {{
                checkboxDraft
                  ? tGrid('base.grid.batch.editCheckboxChecked')
                  : tGrid('base.grid.batch.editCheckboxUnchecked')
              }}
            </span>
            <Switch
              :model-value="checkboxDraft"
              :disabled="submitting"
              :ariaLabel="activeColumn.label"
              data-batch-edit-checkbox-switch="true"
              @update:model-value="val => (checkboxDraft = val)"
            />
          </div>

          <CustomSelect
            v-else-if="activeColumn.type === 'select' || activeColumn.type === 'status'"
            :model-value="singleOptionDraft"
            :options="singleSelectOptions"
            :placeholder="tGrid('base.grid.batch.editSelectPlaceholder')"
            :disabled="submitting || singleSelectOptions.length === 0"
            use-portal-to-body
            data-batch-edit-input="select"
            @update:model-value="val => (singleOptionDraft = String(val))"
          />

          <div
            v-else-if="activeColumn.type === 'multi_select'"
            class="base-grid__batch-edit-multi"
            data-batch-edit-input="multi_select"
          >
            <CustomCheckbox
              v-for="opt in optionItems"
              :key="opt.id"
              :model-value="multiOptionDraft.includes(opt.id)"
              :disabled="submitting"
              :data-batch-edit-multi-option="opt.id"
              @update:model-value="checked => toggleMultiOption(opt.id, Boolean(checked))"
            >
              {{ opt.name }}
            </CustomCheckbox>
            <p v-if="optionItems.length === 0" class="base-grid__dialog-hint">
              {{ tGrid('base.grid.batch.editNoOptions') }}
            </p>
          </div>

          <CustomSelect
            v-else-if="activeColumn.type === 'assignee'"
            :model-value="assigneeDraftKey"
            :options="assigneeSelectOptions"
            :placeholder="
              assigneeLoading
                ? tGrid('base.grid.batch.editLoadingAssignees')
                : (assigneeLoadError ?? tGrid('base.grid.batch.editAssigneePlaceholder'))
            "
            :disabled="submitting || assigneeLoading || assigneeSelectOptions.length === 0"
            use-portal-to-body
            data-batch-edit-input="assignee"
            @update:model-value="val => (assigneeDraftKey = String(val))"
          />

          <CustomTextInput
            v-else-if="REGISTRATION_DRAFT_COLUMN_TYPES.includes(activeColumn.type)"
            control-class="base-table-text-control"
            :model-value="registrationDraft"
            :disabled="submitting"
            :data-batch-edit-input="activeColumn.type"
            @update:model-value="
              val => {
                registrationDraft = val;
                localError = null;
              }
            "
          />
        </template>
      </div>

      <p
        v-if="effectiveError"
        class="base-grid__dialog-error"
        role="alert"
        data-batch-edit-error="true"
      >
        {{ effectiveError }}
      </p>
    </div>

    <template #footer>
      <div class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="submitting" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="submitting || !activeColumn"
          data-batch-edit-submit="true"
          @click="handleSubmit"
        >
          {{
            submitting
              ? tGrid('base.grid.batch.editSubmitting')
              : tGrid('base.grid.batch.editConfirm', { count: selectedCount })
          }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>
