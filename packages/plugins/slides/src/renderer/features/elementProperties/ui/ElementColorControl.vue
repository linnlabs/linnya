<template>
  <!-- 打开色板时焦点先落在这里（autofocus 由 ToolbarMenuButton 识别）：自定义颜色子菜单开着时 Esc 只收起子菜单、
       焦点回到“自定义颜色”这一行，不会冒泡到菜单层把整个色板关掉。 -->
  <div
    ref="surface"
    class="slides-element-color"
    tabindex="-1"
    autofocus
    @keydown.esc="dismissCustom"
  >
    <fieldset
      class="slides-element-color__palette"
      :disabled="disabled"
    >
      <ColorPickerPanel
        :background-colors="ELEMENT_PROPERTY_COLOR_OPTIONS"
        :text-colors="ELEMENT_PROPERTY_COLOR_OPTIONS"
        :current-background-value="color"
        :current-text-value="color"
        :show-background="kind === 'fill'"
        :show-text="kind === 'text'"
        :background-title="label"
        :text-title="label"
        :show-clear-button="false"
        :no-padding="true"
        compare-mode="by-value"
        @select-background="selectPreset($event.value)"
        @select-text="selectPreset($event.value)"
      />
    </fieldset>
    <button
      ref="trigger"
      class="slides-element-color__custom"
      :class="{ 'slides-element-color__custom--current': isCustom }"
      type="button"
      :aria-pressed="isCustom"
      :aria-expanded="open"
      :aria-controls="open ? submenuId : undefined"
      :disabled="disabled"
      @mouseenter="show()"
      @mouseleave="scheduleClose"
      @click="show(true)"
      @keydown="handleRowKeydown"
    >
      <span
        class="slides-element-color__swatch slides-element-color__swatch--small"
        :style="{ '--slides-custom-color': color ?? 'transparent' }"
      />
      <span class="slides-element-color__caption">{{ message('slides.elementProperties.customColor') }}</span>
      <CheckmarkIcon
        v-if="isCustom"
        class="slides-element-color__check"
      />
      <ChevronIcon direction="right" class="slides-element-color__chevron" />
    </button>
    <!-- 留在色板菜单的 DOM 里：点子菜单仍算点在菜单内，焦点归属不变；fixed 定位不受色板滚动裁剪。 -->
    <DropdownPanel
      :id="submenuId"
      ref="submenu"
      :show="open"
      class="slides-element-color__submenu"
      :style="submenuStyle"
      role="group"
      tabindex="-1"
      :aria-label="message('slides.elementProperties.customColor')"
      @mouseenter="keepOpen"
      @mouseleave="scheduleClose"
      @focusout="scheduleClose"
      @pointerdown.stop
      @keydown.stop
      @keydown.esc.stop.prevent="close(true)"
    >
      <div class="slides-element-color__editor">
        <SegmentedTabs
          :model-value="mode"
          :tabs="[{ id: 'hsv', label: 'HSV', disabled }, { id: 'rgb', label: 'RGB', disabled }]"
          :aria-label="message('slides.elementProperties.colorMode')"
          @update:model-value="setMode"
        />
        <template v-if="mode === 'hsv'">
          <div
            class="slides-element-color__plane"
            :style="planeStyle"
            role="group"
            :aria-label="message('slides.elementProperties.colorPlane')"
            @pointerdown.prevent="beginPlane"
            @pointermove="movePlane"
            @pointerup="endPlane"
            @pointercancel="endPlane"
          >
            <span class="slides-element-color__marker" />
          </div>
          <label
            v-for="channel in hsvChannels"
            :key="channel"
            class="slides-element-color__slider"
          >
            <span>{{ message(`slides.elementProperties.${channel}`) }}</span>
            <CustomSlider
              variant="compact"
              :min="0"
              :max="channel === 'hue' ? 359 : 100"
              :model-value="hsv[channel] * (channel === 'hue' ? 1 : 100)"
              :disabled="disabled"
              @update:model-value="setChannel(channel, $event)"
            />
          </label>
        </template>
        <div
          v-else
          class="slides-element-color__rgb"
        >
          <div
            v-for="channel in rgbChannels"
            :key="channel"
            class="slides-element-color__rgb-channel"
          >
            <span :id="`${submenuId}-${channel}`">{{ message(`slides.elementProperties.${channel}`) }}</span>
            <CustomSlider
              variant="compact"
              :min="0"
              :max="255"
              :model-value="rgb[channel]"
              :disabled="disabled"
              :aria-labelledby="`${submenuId}-${channel}`"
              @update:model-value="setRgbChannel(channel, $event)"
            />
            <CustomNumberInput
              :model-value="rgbDraft[channel]"
              variant="panel"
              :input-width="48"
              :min="0"
              :max="255"
              :step="1"
              :disabled="disabled"
              :aria-labelledby="`${submenuId}-${channel}`"
              :aria-invalid="!isValidRgbChannel(rgbDraft[channel])"
              :data-channel="channel"
              @update:model-value="setRgbChannel(channel, $event)"
              @keydown.enter.prevent="apply"
            />
          </div>
        </div>
        <div class="slides-element-color__hex">
          <span
            class="slides-element-color__swatch"
            :style="{ '--slides-custom-color': draftColor }"
          />
          <CustomTextInput
            :model-value="hexDraft"
            size="compact"
            :disabled="disabled"
            :aria-label="message('slides.elementProperties.hex')"
            :aria-invalid="!validHex"
            @update:model-value="setHex"
            @keydown.enter.prevent="apply"
          />
        </div>
        <span
          v-if="!validColor"
          class="slides-element-color__error"
          role="status"
        >
          {{ message(!validRgb ? 'slides.elementProperties.invalidRgb' : 'slides.elementProperties.invalidHex') }}
        </span>
        <ActionButtons
          class="slides-element-color__actions"
          :primary-action-text="message('slides.elementProperties.applyColor')"
          :secondary-action-text="message('slides.elementProperties.cancel')"
          :is-primary-action-disabled="disabled || !validColor"
          @primary-click="apply"
          @secondary-click="close(true)"
        />
      </div>
    </DropdownPanel>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { ActionButtons, ColorPickerPanel, CustomNumberInput, CustomSlider, CustomTextInput, DropdownPanel, SegmentedTabs } from '@linnya/renderer-ui';
import { CheckmarkIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import { ELEMENT_PROPERTY_COLOR_OPTIONS } from '../definitions/elementPropertyPalette';
import { colorPlaneValue, isValidRgbChannel } from '../functions/customColor';
import { useCustomColorDraft } from '../orchestration/useCustomColorDraft';
import { useCustomColorSubmenu } from '../orchestration/useCustomColorSubmenu';
import { useElementPropertyLocalization } from './useElementPropertyLocalization';

const props = defineProps<{
  color: string | null;
  kind: 'text' | 'fill';
  label: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ select: [color: string] }>();
const { elementPropertyMessage: message } = useElementPropertyLocalization();
const surface = ref<HTMLDivElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const submenu = ref<InstanceType<typeof DropdownPanel> | null>(null);
const submenuId = useId();
const hsvChannels = ['hue', 'saturation', 'brightness'] as const;
const rgbChannels = ['red', 'green', 'blue'] as const;
const { mode, hexDraft, hsv, rgbDraft, rgb, draftColor, validHex, validRgb, validColor, reset, setMode, setHex, setHsv, setChannel, setRgbChannel } = useCustomColorDraft();
const { open, style: submenuStyle, show, close, keepOpen, scheduleClose, handleRowKeydown } = useCustomColorSubmenu({
  trigger, panel: computed(() => submenu.value?.element ?? null), surface,
  disabled: computed(() => props.disabled === true), reset: () => { planePointer = null; reset(props.color ?? '#000000'); },
});
const isCustom = computed(() => props.color !== null
  && !ELEMENT_PROPERTY_COLOR_OPTIONS.some(option => option.value.toUpperCase() === props.color?.toUpperCase()));
const planeStyle = computed(() => ({
  '--slides-color-hue': `hsl(${hsv.value.hue} 100% 50%)`,
  '--slides-color-saturation': `${hsv.value.saturation * 100}%`,
  '--slides-color-darkness': `${(1 - hsv.value.brightness) * 100}%`,
}));
let planePointer: number | null = null;
function dismissCustom(event: KeyboardEvent): void {
  if (!open.value) return;
  event.preventDefault();
  event.stopPropagation();
  close(true);
}
function selectPreset(color: string): void { close(); emit('select', color); }
function apply(): void {
  if (props.disabled || !validColor.value) return;
  close();
  emit('select', validColor.value);
}
function beginPlane(event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
  // 色平面本身不是输入控件；拖动时显式保留面板，避免鼠标越界后被悬停计时器关闭。
  void show(true);
  planePointer = event.pointerId;
  event.currentTarget.setPointerCapture(event.pointerId);
  movePlane(event);
}
function movePlane(event: PointerEvent): void {
  if (planePointer !== event.pointerId || !(event.currentTarget instanceof HTMLElement)) return;
  const rect = event.currentTarget.getBoundingClientRect();
  setHsv({ ...hsv.value, ...colorPlaneValue(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height) });
}
function endPlane(event: PointerEvent): void {
  if (planePointer !== event.pointerId) return;
  planePointer = null;
  if (event.currentTarget instanceof HTMLElement && event.currentTarget.hasPointerCapture(event.pointerId)) {
    event.currentTarget.releasePointerCapture(event.pointerId);
  }
}
</script>
