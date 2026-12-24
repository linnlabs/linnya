<script setup lang="ts">
import {
  BaseButton,
  ColorSwatchGrid,
  CustomSelect,
  CustomTextInput,
  IconButton,
  ToolbarMenuButton,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { AddIcon, ChevronIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  listOptionCategorySelectOptions,
  listOptionColorSwatches,
  type EditableColumnOptionDraft,
  type GridDraftOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';

const props = withDefaults(
  defineProps<{
    columnType: 'select' | 'multi_select' | 'status';
    drafts: readonly EditableColumnOptionDraft[];
    busy?: boolean;
    removedExistingNames?: readonly string[];
    /** 任务状态列：类别里多一个“待分诊”，类别带说明，菜单放宽到说明能读成一两行。 */
    withTriage?: boolean;
    /** 验收列：两个选项固定，只能改名称和颜色，不能增删和排序。 */
    fixedSet?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    busy: false,
    removedExistingNames: () => [],
    withTriage: false,
    fixedSet: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  addOption: [];
  removeOption: [key: string];
  updateOption: [
    key: string,
    patch: Partial<{
      readonly name: string;
      readonly category: GridDraftOptionCategory | '';
      readonly color: GridOptionColor | '';
    }>,
  ];
  moveOption: [index: number, delta: -1 | 1];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const categorySelectOptions = computed<readonly CustomSelectOption<GridDraftOptionCategory | ''>[]>(() =>
  listOptionCategorySelectOptions(props.translate, props.withTriage).map(item => ({
    value: item.value,
    text: item.text,
    ...(item.description ? { description: item.description } : {}),
  }))
);

const colorSwatches = computed(() => listOptionColorSwatches(props.translate));

function colorSwatchOf(color: GridOptionColor | '') {
  return colorSwatches.value.find(item => item.value === color);
}

function colorButtonLabel(color: GridOptionColor | ''): string {
  return tGrid('base.grid.column.optionsColor', {
    color: colorSwatchOf(color)?.label ?? tGrid('base.grid.optionColor.none'),
  });
}

function pickColor(key: string, value: string | null, close: () => void): void {
  close();
  emit('updateOption', key, { color: colorSwatches.value.find(item => item.value === value)?.value ?? '' });
}

/**
 * 点“新建选项”后把焦点放进新行的名称框，否则还要再点一次才能输入。
 * 新行由父组件加进 drafts，这里记下点击前已有的 key，等新 key 出现后再聚焦它。
 */
interface FocusableInput {
  focus(): void;
}
const nameInputs = new Map<string, FocusableInput>();
let keysBeforeAdd: ReadonlySet<string> | null = null;

function isFocusableInput(instance: unknown): instance is FocusableInput {
  return (
    typeof instance === 'object' &&
    instance !== null &&
    'focus' in instance &&
    typeof instance.focus === 'function'
  );
}

function bindNameInput(key: string, instance: unknown): void {
  if (isFocusableInput(instance)) nameInputs.set(key, instance);
  else nameInputs.delete(key);
}

function requestAdd(): void {
  keysBeforeAdd = new Set(props.drafts.map(d => d.key));
  emit('addOption');
}

watch(
  () => props.drafts,
  async drafts => {
    const before = keysBeforeAdd;
    if (!before) return;
    const added = drafts.find(d => !before.has(d.key));
    if (!added) return;
    keysBeforeAdd = null;
    await nextTick();
    nameInputs.get(added.key)?.focus();
  }
);

const removedWarningText = computed(() => {
  if (props.removedExistingNames.length === 0) return '';
  return tGrid('base.grid.column.optionsRemovedWarning', {
    names: props.removedExistingNames.join('、'),
  });
});
</script>

<template>
  <div class="base-grid__option-editor" data-option-list-editor="true">
    <div class="base-grid__option-list">
      <div
        v-for="(item, index) in drafts"
        :key="item.key"
        class="base-grid__option-row"
        :data-option-index="index"
        :data-option-color="item.color || 'none'"
      >
        <ToolbarMenuButton
          class="base-grid__option-color"
          :label="colorButtonLabel(item.color)"
          :disabled="busy"
          data-option-color-select="true"
        >
          <span
            class="base-grid__color-swatch"
            :class="{ 'base-grid__color-swatch--none': !item.color }"
            :style="{ backgroundColor: colorSwatchOf(item.color)?.color }"
            :data-selected-color-swatch="item.color || 'none'"
          />
          <template #panel="{ close }">
            <div class="base-grid__option-color-panel">
              <ColorSwatchGrid
                autofocus
                :label="colorButtonLabel(item.color)"
                :options="colorSwatches"
                :empty-option="{ label: tGrid('base.grid.optionColor.none') }"
                :model-value="item.color || null"
                @select="pickColor(item.key, $event, close)"
              />
            </div>
          </template>
        </ToolbarMenuButton>
        <div class="base-grid__option-name">
          <CustomTextInput
            control-class="base-table-text-control"
            size="compact"
            :model-value="item.name"
            :placeholder="tGrid('base.grid.column.optionsNamePlaceholder')"
            :disabled="busy"
            data-option-name-input="true"
            :ref="instance => bindNameInput(item.key, instance)"
            @update:model-value="emit('updateOption', item.key, { name: $event })"
          />
        </div>
        <div v-if="columnType === 'status'" class="base-grid__option-select">
          <CustomSelect
            :model-value="item.category"
            :options="categorySelectOptions"
            :placeholder="tGrid('base.grid.column.optionsCategoryPlaceholder')"
            :disabled="busy"
            :min-width="withTriage ? '200px' : undefined"
            use-portal-to-body
            data-option-category-select="true"
            @update:model-value="emit('updateOption', item.key, { category: $event })"
          />
        </div>
        <div v-if="!fixedSet" class="base-grid__option-row-actions">
          <IconButton
            size="xs"
            variant="ghost"
            :disabled="busy || index === 0"
            :label="tGrid('base.grid.column.optionsMoveUpAria')"
            @click="emit('moveOption', index, -1)"
          >
            <ChevronIcon direction="up" />
          </IconButton>
          <IconButton
            size="xs"
            variant="ghost"
            :disabled="busy || index === drafts.length - 1"
            :label="tGrid('base.grid.column.optionsMoveDownAria')"
            @click="emit('moveOption', index, 1)"
          >
            <ChevronIcon direction="down" />
          </IconButton>
          <IconButton
            size="xs"
            variant="ghost"
            tone="danger"
            :disabled="busy"
            :label="tGrid('base.grid.column.optionsRemoveAria')"
            data-option-remove="true"
            @click="emit('removeOption', item.key)"
          >
            <DeleteIcon />
          </IconButton>
        </div>
      </div>
    </div>

    <div v-if="!fixedSet" class="base-grid__option-toolbar">
      <BaseButton
        variant="secondary"
        size="sm"
        :disabled="busy"
        data-option-add="true"
        @click="requestAdd"
      >
        <template #icon><AddIcon /></template>
        {{ tGrid('base.grid.column.optionsAdd') }}
      </BaseButton>
    </div>

    <p
      v-if="removedWarningText"
      class="base-grid__dialog-warning"
      role="status"
      data-options-removed-warning="true"
    >
      {{ removedWarningText }}
    </p>
  </div>
</template>
