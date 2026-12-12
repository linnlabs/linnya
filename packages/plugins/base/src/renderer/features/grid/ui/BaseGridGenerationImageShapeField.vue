<script setup lang="ts">
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { computed, ref, watch } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import {
  GENERATION_IMAGE_ASPECT_RATIOS,
  GENERATION_IMAGE_SIZES,
  defaultImageShapeForKind,
  formatImageShapeValue,
  isImageShapeMismatched,
  isValidPositiveImageSize,
  type GenerationImageShape,
  type GenerationImageShapeKind,
} from '../functions/gridGeneration';

const CUSTOM_SIZE_VALUE = '__custom__';

const props = withDefaults(
  defineProps<{
    shape: GenerationImageShape | null;
    modelShapeKind: GenerationImageShapeKind | null;
    unavailableReason?: string | null;
    disabled?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    unavailableReason: null,
    disabled: false,
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  'update:shape': [shape: GenerationImageShape];
}>();

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const isPresetSize = (value: string): boolean =>
  (GENERATION_IMAGE_SIZES as readonly string[]).includes(value);

const customSizeSelected = ref(false);

watch(
  () => props.shape,
  next => {
    if (!next || next.kind !== 'size') {
      customSizeSelected.value = false;
      return;
    }
    if (!isPresetSize(next.size)) {
      customSizeSelected.value = true;
    }
  },
  { immediate: true }
);

const isMismatch = computed(() => isImageShapeMismatched(props.shape, props.modelShapeKind));

const mismatchMessage = computed(() => {
  if (!isMismatch.value || !props.shape || !props.modelShapeKind) return '';
  return tGen(
    props.modelShapeKind === 'size'
      ? 'base.grid.generation.imageShapeMismatchToSize'
      : 'base.grid.generation.imageShapeMismatchToRatio',
    { current: formatImageShapeValue(props.shape) }
  );
});

const switchButtonText = computed(() => {
  if (!props.modelShapeKind) return '';
  return tGen(
    props.modelShapeKind === 'size'
      ? 'base.grid.generation.imageShapeSwitchToSize'
      : 'base.grid.generation.imageShapeSwitchToRatio'
  );
});

const sizeOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  ...GENERATION_IMAGE_SIZES.map(size => ({ value: size, text: size })),
  { value: CUSTOM_SIZE_VALUE, text: tGen('base.grid.generation.imageSizeCustomOption') },
]);

const aspectRatioOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  const base = [...GENERATION_IMAGE_ASPECT_RATIOS] as string[];
  if (
    props.shape?.kind === 'aspect_ratio' &&
    props.shape.aspectRatio &&
    !base.includes(props.shape.aspectRatio)
  ) {
    base.push(props.shape.aspectRatio);
  }
  return base.map(ratio => ({ value: ratio, text: ratio }));
});

const sizeSelectValue = computed(() => {
  if (props.shape?.kind !== 'size') return CUSTOM_SIZE_VALUE;
  return customSizeSelected.value || !isPresetSize(props.shape.size)
    ? CUSTOM_SIZE_VALUE
    : props.shape.size;
});

const showCustomSizeInput = computed(
  () => props.shape?.kind === 'size' && sizeSelectValue.value === CUSTOM_SIZE_VALUE
);

const customSizeInvalid = computed(
  () =>
    showCustomSizeInput.value &&
    props.shape?.kind === 'size' &&
    !isValidPositiveImageSize(props.shape.size)
);

function handleSizeSelect(value: string): void {
  if (value === CUSTOM_SIZE_VALUE) {
    customSizeSelected.value = true;
    const current = props.shape?.kind === 'size' ? props.shape.size : GENERATION_IMAGE_SIZES[0];
    emit('update:shape', { kind: 'size', size: current });
    return;
  }
  customSizeSelected.value = false;
  emit('update:shape', { kind: 'size', size: value });
}

function handleCustomSizeInput(value: string): void {
  customSizeSelected.value = true;
  emit('update:shape', { kind: 'size', size: value });
}

function handleAspectRatioSelect(value: string): void {
  emit('update:shape', { kind: 'aspect_ratio', aspectRatio: value });
}

function handleSwitchToModelShape(): void {
  if (!props.modelShapeKind) return;
  customSizeSelected.value = false;
  emit('update:shape', defaultImageShapeForKind(props.modelShapeKind));
}
</script>

<template>
  <div
    v-if="isMismatch"
    class="base-grid-gen__shape-mismatch base-grid-gen__field--wide"
    role="alert"
    data-generation-shape-mismatch="true"
  >
    <span class="base-grid-gen__model-alert-text">{{ mismatchMessage }}</span>
    <BaseButton
      variant="secondary"
      size="sm"
      :disabled="disabled"
      data-generation-shape-switch="true"
      @click="handleSwitchToModelShape"
    >
      {{ switchButtonText }}
    </BaseButton>
  </div>

  <div v-if="!shape" class="base-grid-gen__field" data-generation-shape-field="unavailable">
    <span class="base-grid-gen__label">{{ tGen('base.grid.generation.imageSizeLabel') }}</span>
    <div class="base-grid-gen__shape-unavailable" data-generation-shape-unavailable="true">
      {{ unavailableReason || tGen('base.grid.generation.imageShapeUnavailable') }}
    </div>
  </div>

  <div
    v-else-if="shape.kind === 'size'"
    class="base-grid-gen__field"
    data-generation-shape-field="size"
  >
    <span class="base-grid-gen__label">{{ tGen('base.grid.generation.imageSizeLabel') }}</span>
    <CustomSelect
      :model-value="sizeSelectValue"
      :options="sizeOptions"
      :disabled="disabled"
      use-portal-to-body
      data-generation-image-size-select="true"
      @update:model-value="handleSizeSelect"
    />
    <CustomTextInput
      control-class="base-table-text-control"
      v-if="showCustomSizeInput"
      :model-value="shape.size"
      :placeholder="tGen('base.grid.generation.imageSizeCustomPlaceholder')"
      :disabled="disabled"
      data-generation-image-size-custom="true"
      @update:model-value="handleCustomSizeInput"
    />
    <span
      v-if="customSizeInvalid"
      class="base-grid-gen__shape-error"
      data-generation-image-size-error="true"
    >
      {{ tGen('base.grid.generation.validationInvalidImageSize') }}
    </span>
  </div>

  <div v-else class="base-grid-gen__field" data-generation-shape-field="aspect_ratio">
    <span class="base-grid-gen__label">{{ tGen('base.grid.generation.imageShapeLabel') }}</span>
    <CustomSelect
      :model-value="shape.aspectRatio"
      :options="aspectRatioOptions"
      :disabled="disabled"
      use-portal-to-body
      data-generation-image-ratio-select="true"
      @update:model-value="handleAspectRatioSelect"
    />
  </div>
</template>
