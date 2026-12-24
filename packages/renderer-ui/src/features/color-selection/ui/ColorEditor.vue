<template>
  <div class="linnya-color-editor">
    <div
      class="linnya-color-editor__plane"
      :style="planeStyle"
      role="slider"
      :tabindex="disabled ? -1 : 0"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="saturationPercent"
      :aria-valuetext="planeText"
      :aria-label="sharedComponentMessage('shared.colorEditor.plane')"
      :aria-disabled="disabled"
      @pointerdown.prevent="beginPlane"
      @pointermove="movePlane"
      @pointerup="endPlane"
      @pointercancel="endPlane"
      @keydown="nudgePlane"
    >
      <span class="linnya-color-editor__marker" />
    </div>
    <CustomSlider
      class="linnya-color-editor__hue"
      :style="{ '--linnya-color-editor-hue': hueColor }"
      variant="compact"
      :min="0"
      :max="359"
      :model-value="hsv.h"
      :disabled="disabled"
      :aria-label="sharedComponentMessage('shared.colorEditor.hue')"
      @update:model-value="setHsv({ ...hsv, h: $event })"
    />
    <div class="linnya-color-editor__hex">
      <span class="linnya-color-editor__preview" :style="{ backgroundColor: draftColor }" aria-hidden="true" />
      <CustomTextInput
        class="linnya-color-editor__hex-input"
        :model-value="hexDraft"
        size="compact"
        :disabled="disabled"
        :aria-label="sharedComponentMessage('shared.colorEditor.hex')"
        :aria-invalid="!validColor"
        @update:model-value="setHex"
        @keydown.enter.prevent="apply"
      />
    </div>
    <span v-if="!validColor" class="linnya-color-editor__error" role="status">
      {{ sharedComponentMessage('shared.colorEditor.invalidHex') }}
    </span>
    <ActionButtons
      class="linnya-color-editor__actions"
      :primary-action-text="sharedComponentMessage('shared.colorEditor.apply')"
      :secondary-action-text="sharedComponentMessage('shared.colorEditor.cancel')"
      :is-primary-action-disabled="disabled || !validColor"
      @primary-click="apply"
      @secondary-click="emit('cancel')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useSharedComponentLocalization } from '../../../localization';
import { ActionButtons } from '../../actions';
import { CustomSlider } from '../../number-entry';
import { CustomTextInput } from '../../text-entry';
import { useColorEditorDraft } from '../composables/useColorEditorDraft';
import type { ColorEditorProps } from '../definitions/colorEditor';
import { colorPlaneValue, moveColorPlane } from '../functions/colorEditor';

/** 自定义颜色：取色区选饱和度与明度，色相条选色相，也可以直接输入色号。浮层位置与关闭时机归调用方。 */
const props = withDefaults(defineProps<ColorEditorProps>(), { initialColor: null, disabled: false });
const emit = defineEmits<{ apply: [color: string]; cancel: [] }>();
const { sharedComponentMessage } = useSharedComponentLocalization();
const { hexDraft, hsv, draftColor, validColor, setHex, setHsv } = useColorEditorDraft(props.initialColor);

const hueColor = computed(() => `hsl(${hsv.value.h} 100% 50%)`);
const saturationPercent = computed(() => Math.round(hsv.value.s * 100));
const planeText = computed(() => sharedComponentMessage('shared.colorEditor.planeValue', {
  saturation: saturationPercent.value,
  brightness: Math.round(hsv.value.v * 100),
}));
const planeStyle = computed(() => ({
  '--linnya-color-editor-hue': hueColor.value,
  '--linnya-color-editor-x': `${hsv.value.s * 100}%`,
  '--linnya-color-editor-y': `${(1 - hsv.value.v) * 100}%`,
}));

let planePointer: number | null = null;

function beginPlane(event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
  planePointer = event.pointerId;
  event.currentTarget.setPointerCapture(event.pointerId);
  // 阻止了默认行为（避免拖动时选中文字），焦点要自己给，之后才能用方向键微调。
  event.currentTarget.focus({ preventScroll: true });
  movePlane(event);
}

function movePlane(event: PointerEvent): void {
  if (planePointer !== event.pointerId || !(event.currentTarget instanceof HTMLElement)) return;
  const rect = event.currentTarget.getBoundingClientRect();
  setHsv({
    ...hsv.value,
    ...colorPlaneValue(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height),
  });
}

function endPlane(event: PointerEvent): void {
  if (planePointer === event.pointerId) planePointer = null;
}

function nudgePlane(event: KeyboardEvent): void {
  if (props.disabled) return;
  const next = moveColorPlane(hsv.value, event.key, event.shiftKey);
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  setHsv(next);
}

function apply(): void {
  if (!props.disabled && validColor.value) emit('apply', validColor.value);
}
</script>
