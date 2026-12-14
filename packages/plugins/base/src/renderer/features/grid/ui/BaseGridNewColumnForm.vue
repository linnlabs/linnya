<script setup lang="ts">
import {
  CustomSelect,
  CustomTextInput,
  CustomTextarea,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import type {
  BaseColumnFormat,
  BaseColumnOption,
  BaseColumnPlacement,
  BaseColumnTypeId,
} from '@plugin/base/shared';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  createDefaultStatusOptionDrafts,
  isOptionEditableColumnType,
  listColumnTypeGroups,
  normalizeEditableColumnOptions,
  pickNextOptionColor,
  type EditableColumnOptionDraft,
  type GridOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import { columnFormatOf, isDisplaySettingsColumnType } from '../functions/columnFormat';
import BaseGridColumnTypeSelect from './BaseGridColumnTypeSelect.vue';
import BaseGridDisplayTypeSettings from './BaseGridDisplayTypeSettings.vue';

export interface BaseGridCreateColumnSubmitPayload {
  readonly name: string;
  readonly type: BaseColumnTypeId;
  readonly options?: readonly BaseColumnOption[];
  readonly targetTableId?: string;
  /** 货币、百分比、评分、自动编号的显示设置；自动编号的前缀和位数要在建列时定，存量行按它编号。 */
  readonly settings?: BaseColumnFormat;
  readonly allowSimilar: boolean;
}

export interface BaseGridNewColumnPlacement {
  readonly anchorColumnId: string;
  readonly anchorColumnLabel: string;
  readonly side: 'left' | 'right';
}

export interface BaseGridAddColumnRequest {
  readonly anchorEl: HTMLElement;
  readonly placement?: BaseGridNewColumnPlacement;
  readonly fromHeader?: boolean;
}

export interface BaseGridNewColumnSubmitPayload extends BaseGridCreateColumnSubmitPayload {
  readonly placement?: BaseColumnPlacement;
}

const props = withDefaults(
  defineProps<{
    visible: boolean;
    placement?: BaseGridNewColumnPlacement | null;
    busy?: boolean;
    error?: string | null;
    similarName?: string | null;
    relationTables?: readonly { readonly id: string; readonly name: string }[];
    defaultTargetTableId?: string;
    initialType?: BaseColumnTypeId;
    translate?: GridTranslateFn;
  }>(),
  {
    placement: null,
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
  'update:type': [type: BaseColumnTypeId];
  submit: [payload: BaseGridNewColumnSubmitPayload];
  layoutChange: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const nameHostRef = ref<HTMLElement | null>(null);

const name = ref('');
const type = ref<BaseColumnTypeId>(props.initialType);
const optionsText = ref('');
const autoFilledStatusOptions = shallowRef(false);
const targetTableId = ref(props.defaultTargetTableId);
const typeSettings = ref<BaseColumnFormat>({});
const localError = ref<string | null>(null);

const isChoiceColumnType = computed(() => isOptionEditableColumnType(type.value));

function defaultStatusOptionsLines(): string {
  return createDefaultStatusOptionDrafts(props.translate)
    .map(draft => draft.name)
    .join('\n');
}

function inferStatusCategory(
  label: string,
  index: number,
  total: number
): GridOptionCategory {
  const lower = label.trim().toLowerCase();
  if (lower.includes('取消') || lower.includes('cancel')) return 'canceled';
  if (lower.includes('完成') || lower.includes('done') || lower.includes('closed')) return 'done';
  if (lower.includes('审核') || lower.includes('确认') || lower.includes('review')) return 'review';
  if (lower.includes('进行') || lower.includes('doing') || lower.includes('progress')) return 'doing';
  if (lower.includes('待办') || lower.includes('todo') || lower.includes('open')) return 'todo';
  if (index === 0) return 'todo';
  if (index === total - 1 && total >= 2) return 'done';
  return 'doing';
}

const insertHintText = computed(() => {
  if (!props.placement) return '';
  return tGrid(
    props.placement.side === 'left'
      ? 'base.grid.column.insertLeftHint'
      : 'base.grid.column.insertRightHint',
    { column: props.placement.anchorColumnLabel }
  );
});

const typeGroups = computed(() => listColumnTypeGroups(props.translate));

const relationTableOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.relationTables.map(item => ({ value: item.id, text: item.name }))
);

const displayError = computed(() => localError.value ?? (props.error || null));
const canSubmit = computed(() => Boolean(name.value.trim()) && !props.busy);
const confirmSimilar = computed(
  () => Boolean(props.similarName && props.similarName === name.value.trim())
);

function resetState(): void {
  name.value = '';
  type.value = props.initialType;
  if (props.initialType === 'status') {
    optionsText.value = defaultStatusOptionsLines();
    autoFilledStatusOptions.value = true;
  } else {
    optionsText.value = '';
    autoFilledStatusOptions.value = false;
  }
  targetTableId.value = props.defaultTargetTableId;
  typeSettings.value = {};
  localError.value = null;
}

function focusName(): void {
  const input = nameHostRef.value?.querySelector<HTMLInputElement>('input');
  input?.focus({ preventScroll: true });
}

watch(
  [() => props.visible, () => props.placement],
  ([visible]) => {
    if (!visible) return;
    resetState();
    void nextTick(() => {
      emit('layoutChange');
      focusName();
    });
  },
  { immediate: true }
);

function selectColumnType(nextType: BaseColumnTypeId): void {
  if (props.busy) return;
  const changed = nextType !== type.value;
  type.value = nextType;
  // 不同类型的设置互不通用（货币的小数位与百分比的不是一回事），换类型就从头设。
  if (changed) typeSettings.value = {};
  if (nextType === 'status') {
    if (!optionsText.value.trim()) {
      optionsText.value = defaultStatusOptionsLines();
      autoFilledStatusOptions.value = true;
    }
  } else if (nextType === 'select' || nextType === 'multi_select') {
    if (autoFilledStatusOptions.value) {
      optionsText.value = '';
      autoFilledStatusOptions.value = false;
    }
  }
  localError.value = null;
  if (changed) {
    emit('update:type', nextType);
  }
  // 换类型会增减下方的选项、关联表等输入，弹层要按新高度重新摆放。
  void nextTick(() => emit('layoutChange'));
}

function handleOptionsInput(nextValue: string): void {
  optionsText.value = nextValue;
  autoFilledStatusOptions.value = false;
  localError.value = null;
}

function handleOptionsKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    handleSubmit();
  }
}

function handleNameKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  handleSubmit();
}

function handleSubmit(): void {
  if (props.busy) return;
  const trimmedName = name.value.trim();
  if (!trimmedName) return;

  let resolvedOptions: BaseGridCreateColumnSubmitPayload['options'];
  if (isOptionEditableColumnType(type.value)) {
    const lines = optionsText.value
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      localError.value = tGrid('base.grid.column.createOptionsRequired');
      return;
    }
    const usedColors: GridOptionColor[] = [];
    const drafts: EditableColumnOptionDraft[] = lines.map((line, index) => {
      const color = pickNextOptionColor(usedColors);
      usedColors.push(color);
      return {
        key: `new_opt_${index}`,
        name: line,
        category:
          type.value === 'status' ? inferStatusCategory(line, index, lines.length) : '',
        color,
      };
    });
    const normalized = normalizeEditableColumnOptions(drafts, props.translate);
    if (!normalized.ok) {
      localError.value = normalized.message;
      return;
    }
    resolvedOptions = normalized.options;
  }

  localError.value = null;
  const settings = isDisplaySettingsColumnType(type.value)
    ? columnFormatOf(type.value, typeSettings.value)
    : {};
  emit('submit', {
    name: trimmedName,
    type: type.value,
    ...(resolvedOptions ? { options: resolvedOptions } : {}),
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
    ...(type.value === 'relation' && targetTableId.value
      ? { targetTableId: targetTableId.value }
      : {}),
    allowSimilar: confirmSimilar.value,
    ...(props.placement
      ? {
          placement: {
            anchorColumnId: props.placement.anchorColumnId,
            side: props.placement.side,
          },
        }
      : {}),
  });
}

defineExpose({
  canSubmit,
  confirmSimilar,
  focusName,
  resetState,
  submit: handleSubmit,
});
</script>

<template>
  <p
    v-if="insertHintText"
    class="base-grid__new-col-hint"
    data-new-col-insert-hint="true"
  >
    {{ insertHintText }}
  </p>

  <div ref="nameHostRef" class="base-grid__new-col-name">
    <CustomTextInput
      control-class="base-table-text-control"
      :model-value="name"
      :placeholder="tGrid('base.grid.column.createNameLabel')"
      :aria-label="tGrid('base.grid.column.createNameLabel')"
      :disabled="busy"
      data-create-col-name="true"
      @update:model-value="name = $event"
      @keydown="handleNameKeydown"
    />
  </div>

  <BaseGridColumnTypeSelect
    :model-value="type"
    :groups="typeGroups"
    :label="tGrid('base.grid.column.createTypeLabel')"
    :search-placeholder="tGrid('base.grid.column.typeSearchPlaceholder')"
    :disabled="busy"
    data-new-col-type="true"
    @update:model-value="selectColumnType"
  />

  <label
    v-if="isChoiceColumnType"
    class="base-grid__new-col-options"
  >
    <span class="base-grid__new-col-hint">
      {{ tGrid('base.grid.column.createOptionsLabel') }}
    </span>
    <CustomTextarea
      control-class="base-table-text-control"
      :model-value="optionsText"
      :rows="3"
      :placeholder="tGrid('base.grid.column.createOptionsPlaceholder')"
      :aria-label="tGrid('base.grid.column.createOptionsLabel')"
      :disabled="busy"
      data-create-col-options="true"
      @update:model-value="handleOptionsInput"
      @keydown="handleOptionsKeydown"
    />
  </label>

  <label
    v-if="type === 'relation'"
    class="base-grid__new-col-relation"
  >
    <span class="base-grid__new-col-hint">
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

  <!-- 图片列和文件列名字相近、用途不同：一个由 Linnya 保管一份，一个只记文件在哪。 -->
  <p
    v-if="(type === 'file' || type === 'image')"
    class="base-grid__new-col-hint"
    data-new-col-file-hint="true"
  >
    {{ tGrid('base.grid.column.fileOrImageHint') }}
  </p>

  <BaseGridDisplayTypeSettings
    v-if="isDisplaySettingsColumnType(type)"
    :type="type"
    :settings="typeSettings"
    :disabled="busy"
    :translate="translate"
    @update:settings="typeSettings = $event"
  />

  <p v-if="displayError" class="base-grid__dialog-error" role="alert">
    {{ displayError }}
  </p>
</template>
