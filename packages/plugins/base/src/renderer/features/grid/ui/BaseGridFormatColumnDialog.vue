<script setup lang="ts">
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  Modal,
  SegmentedTabs,
  Switch,
  type CustomSelectOption,
  type SegmentedTabItem,
} from '@linnya/renderer-ui';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { formatNumberWithColumnFormat } from '../functions/numberFormat';
import type { GridActiveColumnDialog } from '../orchestration/useGridColumnMenu';

type FormatDialogState = Extract<GridActiveColumnDialog, { readonly kind: 'format' }>;

export interface FormatColumnDraftPatch {
  readonly multiline?: boolean;
  readonly decimalPlaces?: number | null;
  readonly useGrouping?: boolean;
  readonly prefix?: string;
  readonly suffix?: string;
}

const props = withDefaults(
  defineProps<{
    dialog: FormatDialogState;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:draft': [patch: FormatColumnDraftPatch];
  submit: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const isNumberColumn = computed(() => props.dialog.column.type === 'number');

const decimalOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: 'auto', text: tGrid('base.grid.column.format.decimalAuto') },
  { value: '0', text: '0' },
  { value: '1', text: '1' },
  { value: '2', text: '2' },
  { value: '3', text: '3' },
  { value: '4', text: '4' },
  { value: '6', text: '6' },
  { value: '8', text: '8' },
]);

const selectedDecimalValue = computed<string>(() =>
  props.dialog.decimalPlaces === null ? 'auto' : String(props.dialog.decimalPlaces)
);

const textModeTabs = computed<readonly SegmentedTabItem[]>(() => [
  { id: 'single', label: tGrid('base.grid.column.format.textSingleLine') },
  { id: 'multi', label: tGrid('base.grid.column.format.textMultiLine') },
]);

const selectedTextMode = computed<string>(() => (props.dialog.multiline ? 'multi' : 'single'));

const numberPreviewText = computed(() =>
  formatNumberWithColumnFormat(12345.678, {
    settings: {
      ...(props.dialog.decimalPlaces !== null
        ? { decimalPlaces: props.dialog.decimalPlaces }
        : {}),
      useGrouping: props.dialog.useGrouping,
      ...(props.dialog.prefix ? { prefix: props.dialog.prefix } : {}),
      ...(props.dialog.suffix ? { suffix: props.dialog.suffix } : {}),
    },
  })
);

function handleDecimalChange(raw: string): void {
  if (raw === 'auto') {
    emit('update:draft', { decimalPlaces: null });
    return;
  }
  const parsed = Number.parseInt(raw, 10);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 20) {
    emit('update:draft', { decimalPlaces: parsed });
  }
}

function handleTextModeChange(raw: string): void {
  emit('update:draft', { multiline: raw === 'multi' });
}
</script>

<template>
  <Modal
    :is-visible="true"
    :title="tGrid('base.grid.column.format.title', { column: dialog.column.label })"
    width="420px"
    @close="emit('close')"
  >
    <div class="base-grid__dialog-body" data-column-dialog="format">
      <template v-if="isNumberColumn">
        <label class="base-grid__dialog-field">
          <span class="base-grid__dialog-label">
            {{ tGrid('base.grid.column.format.decimalLabel') }}
          </span>
          <CustomSelect
            :model-value="selectedDecimalValue"
            :options="decimalOptions"
            :disabled="dialog.busy"
            use-portal-to-body
            data-format-decimals="true"
            @update:model-value="val => handleDecimalChange(String(val))"
          />
        </label>

        <div class="base-grid__format-switch-row">
          <span class="base-grid__dialog-label">
            {{ tGrid('base.grid.column.format.groupingLabel') }}
          </span>
          <Switch
            :model-value="dialog.useGrouping"
            :disabled="dialog.busy"
            :ariaLabel="tGrid('base.grid.column.format.groupingLabel')"
            data-format-grouping="true"
            @update:model-value="val => emit('update:draft', { useGrouping: val })"
          />
        </div>

        <div class="base-grid__format-affix-grid">
          <label class="base-grid__dialog-field">
            <span class="base-grid__dialog-label">
              {{ tGrid('base.grid.column.format.prefixLabel') }}
            </span>
            <CustomTextInput
              :model-value="dialog.prefix"
              :placeholder="tGrid('base.grid.column.format.prefixPlaceholder')"
              :disabled="dialog.busy"
              data-format-prefix="true"
              @update:model-value="val => emit('update:draft', { prefix: val })"
            />
          </label>
          <label class="base-grid__dialog-field">
            <span class="base-grid__dialog-label">
              {{ tGrid('base.grid.column.format.suffixLabel') }}
            </span>
            <CustomTextInput
              :model-value="dialog.suffix"
              :placeholder="tGrid('base.grid.column.format.suffixPlaceholder')"
              :disabled="dialog.busy"
              data-format-suffix="true"
              @update:model-value="val => emit('update:draft', { suffix: val })"
            />
          </label>
        </div>

        <div class="base-grid__format-preview" data-format-preview="true">
          <span class="base-grid__format-preview-label">
            {{ tGrid('base.grid.column.format.previewLabel') }}
          </span>
          <span class="base-grid__format-preview-value">{{ numberPreviewText }}</span>
        </div>
      </template>

      <template v-else>
        <div class="base-grid__dialog-field">
          <span class="base-grid__dialog-label">
            {{ tGrid('base.grid.column.format.textLinesLabel') }}
          </span>
          <SegmentedTabs
            :model-value="selectedTextMode"
            :tabs="textModeTabs"
            :ariaLabel="tGrid('base.grid.column.format.textLinesLabel')"
            data-format-text-mode="true"
            @update:model-value="val => handleTextModeChange(String(val))"
          />
        </div>
        <p class="base-grid__dialog-hint">
          {{ tGrid('base.grid.column.format.textLinesHint') }}
        </p>
      </template>

      <p v-if="dialog.error" class="base-grid__dialog-error" role="alert">
        {{ dialog.error }}
      </p>
    </div>

    <template #footer>
      <div class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="dialog.busy"
          data-format-save="true"
          @click="emit('submit')"
        >
          {{ tGrid('base.grid.column.format.save') }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>
