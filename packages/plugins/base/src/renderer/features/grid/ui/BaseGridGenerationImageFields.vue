<script setup lang="ts">
import {
  CustomSelect,
  CustomTextInput,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { computed } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  GENERATION_IMAGE_COUNTS,
  listReferenceEligibleColumns,
  type GenerationImageShape,
  type GenerationImageShapeKind,
} from '../functions/gridGeneration';
import BaseGridGenerationImageShapeField from './BaseGridGenerationImageShapeField.vue';

const props = withDefaults(
  defineProps<{
    shape: GenerationImageShape | null;
    modelShapeKind: GenerationImageShapeKind | null;
    unavailableReason?: string | null;
    imageCount: number;
    referenceColumnId: string;
    referenceFieldId: string;
    allColumns: readonly BaseGridColumn[];
    excludeColumnId?: string;
    disabled?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    unavailableReason: null,
    excludeColumnId: undefined,
    disabled: false,
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  'update:shape': [shape: GenerationImageShape];
  'update:imageCount': [count: number];
  'update:referenceColumnId': [columnId: string];
  'update:referenceFieldId': [fieldId: string];
}>();

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const imageCountOptions = computed<readonly CustomSelectOption<number>[]>(() =>
  GENERATION_IMAGE_COUNTS.map(n => ({ value: n, text: String(n) }))
);

const referenceColumns = computed(() =>
  listReferenceEligibleColumns(props.allColumns, props.excludeColumnId)
);

const referenceColumnOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: '', text: tGen('base.grid.generation.referenceColumnNone') },
  ...referenceColumns.value.map(col => ({ value: col.id, text: col.label })),
]);

const selectedReferenceIsRelation = computed(() => {
  if (!props.referenceColumnId) return false;
  return referenceColumns.value.find(c => c.id === props.referenceColumnId)?.type === 'relation';
});

const SELECT_OPEN_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', ' ']);

/**
 * 弹窗正文较矮触发纵向滚动时，若尺寸/张数/参考图选择器被滚出或部分裁切在可视区外，
 * 先同步滚回可视区再交由 CustomSelect 打开，防止 Portal 下拉菜单落到弹窗下沿之外。
 */
function ensureCollapsedSelectVisible(target: EventTarget | null): void {
  if (!(target instanceof Element)) return;
  const trigger = target.closest('button[aria-haspopup]');
  if (!(trigger instanceof HTMLElement) || trigger.getAttribute('aria-expanded') === 'true') {
    return;
  }
  const field = trigger.closest('.base-grid-gen__field');
  const subject = field instanceof HTMLElement ? field : trigger;
  if (typeof subject.scrollIntoView !== 'function') return;

  let ancestor = subject.parentElement;
  while (ancestor) {
    const overflowY = window.getComputedStyle(ancestor).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
      const containerRect = ancestor.getBoundingClientRect();
      const subjectRect = subject.getBoundingClientRect();
      if (subjectRect.top < containerRect.top - 1 || subjectRect.bottom > containerRect.bottom + 1) {
        subject.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        return;
      }
    }
    ancestor = ancestor.parentElement;
  }
}

function handleSelectTriggerClickCapture(event: MouseEvent): void {
  ensureCollapsedSelectVisible(event.target);
}

function handleSelectTriggerKeydownCapture(event: KeyboardEvent): void {
  if (!SELECT_OPEN_KEYS.has(event.key)) return;
  ensureCollapsedSelectVisible(event.target);
}
</script>

<template>
  <div
    class="base-grid-gen__image-grid"
    @click.capture="handleSelectTriggerClickCapture"
    @keydown.capture="handleSelectTriggerKeydownCapture"
  >
    <BaseGridGenerationImageShapeField
      :shape="shape"
      :model-shape-kind="modelShapeKind"
      :unavailable-reason="unavailableReason"
      :disabled="disabled"
      :translate="translate"
      @update:shape="emit('update:shape', $event)"
    />
    <label class="base-grid-gen__field">
      <span class="base-grid-gen__label">{{ tGen('base.grid.generation.imageCountLabel') }}</span>
      <CustomSelect
        :model-value="imageCount"
        :options="imageCountOptions"
        :disabled="disabled"
        use-portal-to-body
        @update:model-value="emit('update:imageCount', $event)"
      />
    </label>
    <label class="base-grid-gen__field base-grid-gen__field--wide">
      <span class="base-grid-gen__label">
        {{ tGen('base.grid.generation.referenceColumnLabel') }}
      </span>
      <CustomSelect
        :model-value="referenceColumnId"
        :options="referenceColumnOptions"
        :disabled="disabled"
        use-portal-to-body
        @update:model-value="emit('update:referenceColumnId', $event)"
      />
    </label>
    <label
      v-if="selectedReferenceIsRelation"
      class="base-grid-gen__field base-grid-gen__field--wide"
    >
      <span class="base-grid-gen__label">
        {{ tGen('base.grid.generation.referenceFieldLabel') }}
      </span>
      <CustomTextInput
        :model-value="referenceFieldId"
        :disabled="disabled"
        @update:model-value="emit('update:referenceFieldId', $event)"
      />
    </label>
  </div>
</template>
