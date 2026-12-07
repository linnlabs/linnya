<script setup lang="ts">
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  Modal,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import type { BaseColumnOption, BaseColumnTypeId } from '@plugin/base/shared';
import { computed, ref, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  createDefaultOptionDraftsForColumnType,
  createNextOptionDraft,
  isOptionEditableColumnType,
  listColumnTypeSelectOptions,
  normalizeEditableColumnOptions,
  type EditableColumnOptionDraft,
  type GridOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import BaseGridOptionListEditor from './BaseGridOptionListEditor.vue';

export interface BaseGridCreateColumnSubmitPayload {
  readonly name: string;
  readonly type: BaseColumnTypeId;
  readonly options?: readonly BaseColumnOption[];
  readonly targetTableId?: string;
  readonly allowSimilar: boolean;
}

const props = withDefaults(
  defineProps<{
    visible: boolean;
    busy?: boolean;
    error?: string | null;
    similarName?: string | null;
    relationTables?: readonly { readonly id: string; readonly name: string }[];
    defaultTargetTableId?: string;
    initialType?: BaseColumnTypeId;
    translate?: GridTranslateFn;
  }>(),
  {
    busy: false,
    error: null,
    similarName: null,
    relationTables: () => [],
    defaultTargetTableId: '',
    initialType: 'text',
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:type': [type: BaseColumnTypeId];
  submit: [payload: BaseGridCreateColumnSubmitPayload];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

let nextDraftSeq = 0;
const name = ref('');
const type = ref<BaseColumnTypeId>(props.initialType);
const targetTableId = ref(props.defaultTargetTableId);
const optionDrafts = ref<readonly EditableColumnOptionDraft[]>([]);
const localError = ref<string | null>(null);

const choiceColumnType = computed<'select' | 'multi_select' | 'status' | null>(() =>
  isOptionEditableColumnType(type.value) ? type.value : null
);
const isChoiceType = computed(() => choiceColumnType.value !== null);

const typeSelectOptions = computed<readonly CustomSelectOption<BaseColumnTypeId>[]>(() =>
  listColumnTypeSelectOptions(props.translate).map(item => ({
    value: item.value,
    text: item.text,
  }))
);

const relationTableOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.relationTables.map(item => ({ value: item.id, text: item.name }))
);

const modalWidth = computed(() => (isChoiceType.value ? '580px' : '420px'));
const displayError = computed(() => localError.value ?? props.error ?? null);
const confirmSimilar = computed(
  () => Boolean(props.similarName && props.similarName === name.value.trim())
);

function resetOptionDraftsForType(nextType: BaseColumnTypeId): void {
  if (isOptionEditableColumnType(nextType)) {
    optionDrafts.value = createDefaultOptionDraftsForColumnType(nextType, props.translate);
  } else {
    optionDrafts.value = [];
  }
}

watch(
  () => props.visible,
  visible => {
    if (!visible) return;
    name.value = '';
    type.value = props.initialType;
    targetTableId.value = props.defaultTargetTableId;
    localError.value = null;
    resetOptionDraftsForType(props.initialType);
  },
  { immediate: true }
);

function handleTypeChange(nextType: BaseColumnTypeId): void {
  if (nextType === type.value) return;
  type.value = nextType;
  localError.value = null;
  resetOptionDraftsForType(nextType);
  emit('update:type', nextType);
}

function addOption(): void {
  if (!isOptionEditableColumnType(type.value) || props.busy) return;
  nextDraftSeq += 1;
  optionDrafts.value = [
    ...optionDrafts.value,
    createNextOptionDraft(optionDrafts.value, type.value, `create:${nextDraftSeq}`),
  ];
  localError.value = null;
}

function removeOption(key: string): void {
  if (props.busy) return;
  optionDrafts.value = optionDrafts.value.filter(item => item.key !== key);
  localError.value = null;
}

function updateOption(
  key: string,
  patch: Partial<{
    readonly name: string;
    readonly category: GridOptionCategory | '';
    readonly color: GridOptionColor | '';
  }>
): void {
  if (props.busy) return;
  optionDrafts.value = optionDrafts.value.map(item =>
    item.key === key ? { ...item, ...patch } : item
  );
  localError.value = null;
}

function moveOption(index: number, delta: -1 | 1): void {
  if (props.busy) return;
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= optionDrafts.value.length) return;
  const copy = optionDrafts.value.slice();
  const [moved] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, moved);
  optionDrafts.value = copy;
}

function handleSubmit(): void {
  if (props.busy) return;
  const trimmedName = name.value.trim();
  if (!trimmedName) return;

  let options: readonly BaseColumnOption[] | undefined;
  if (isOptionEditableColumnType(type.value)) {
    const nonBlank = optionDrafts.value.filter(draft => draft.name.trim().length > 0);
    if (nonBlank.length === 0) {
      localError.value = tGrid('base.grid.column.optionsEmpty');
      return;
    }
    const normalized = normalizeEditableColumnOptions(nonBlank, props.translate);
    if (!normalized.ok) {
      localError.value = normalized.message;
      return;
    }
    options = normalized.options;
  }

  localError.value = null;
  emit('submit', {
    name: trimmedName,
    type: type.value,
    ...(options ? { options } : {}),
    ...(type.value === 'relation' && targetTableId.value
      ? { targetTableId: targetTableId.value }
      : {}),
    allowSimilar: confirmSimilar.value,
  });
}
</script>

<template>
  <Modal
    v-if="visible"
    :is-visible="true"
    :title="tGrid('base.grid.column.createTitle')"
    :width="modalWidth"
    @close="emit('close')"
  >
    <div class="base-grid__dialog-body" data-column-dialog="create">
      <label class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.createNameLabel') }}
        </span>
        <CustomTextInput
          :model-value="name"
          :placeholder="tGrid('base.grid.column.createNamePlaceholder')"
          :disabled="busy"
          data-create-col-name="true"
          @update:model-value="name = $event"
        />
      </label>

      <label class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.createTypeLabel') }}
        </span>
        <CustomSelect
          :model-value="type"
          :options="typeSelectOptions"
          :disabled="busy"
          use-portal-to-body
          options-max-height="min(460px, calc(100vh - 32px))"
          data-create-col-type="true"
          @update:model-value="handleTypeChange"
        />
      </label>

      <label v-if="type === 'relation'" class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.createTargetTableLabel') }}
        </span>
        <CustomSelect
          :model-value="targetTableId"
          :options="relationTableOptions"
          :disabled="busy"
          use-portal-to-body
          data-create-col-target="true"
          @update:model-value="targetTableId = $event"
        />
      </label>

      <div v-if="choiceColumnType" class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.createOptionsLabel') }}
        </span>
        <BaseGridOptionListEditor
          :column-type="choiceColumnType"
          :drafts="optionDrafts"
          :busy="busy"
          :translate="translate"
          @add-option="addOption"
          @remove-option="removeOption"
          @update-option="updateOption"
          @move-option="moveOption"
        />
      </div>

      <p v-if="displayError" class="base-grid__dialog-error" role="alert">
        {{ displayError }}
      </p>
    </div>

    <template #footer>
      <div class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="!name.trim() || busy"
          data-create-col-submit="true"
          @click="handleSubmit"
        >
          {{
            tGrid(
              confirmSimilar
                ? 'base.grid.column.createConfirmSimilar'
                : 'base.grid.column.createConfirm'
            )
          }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>
