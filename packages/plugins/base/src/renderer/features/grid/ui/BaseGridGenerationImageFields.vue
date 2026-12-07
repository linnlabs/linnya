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
</script>

<template>
  <div class="base-grid-gen__image-grid">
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
