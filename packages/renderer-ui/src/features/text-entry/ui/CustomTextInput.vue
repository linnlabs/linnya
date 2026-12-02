<template>
  <span
    class="tt-text-field"
    :class="[
      `tt-text-field--${size}`,
      { 'tt-text-field--borderless': !bordered },
      { 'tt-text-field--clearable': clearable },
      { 'tt-text-field--with-icon': Boolean($slots.icon) },
      rootClass,
    ]"
    :style="rootStyle"
  >
    <!-- 前置图标只辅助识别（如搜索的放大镜），输入框的可访问名称仍由 placeholder 或 aria-label 提供。 -->
    <span
      v-if="$slots.icon"
      class="tt-text-field__icon"
      aria-hidden="true"
    >
      <slot name="icon" />
    </span>
    <input
      ref="inputRef"
      class="tt-text-field__control"
      :class="controlClass"
      :type="type"
      :value="draftValue"
      :placeholder="placeholder"
      :disabled="disabled"
      v-bind="inputAttrs"
      @input="handleInput"
      @change="handleChange"
    />
    <IconButton
      v-if="clearable && draftValue && !disabled"
      class="tt-text-field__clear"
      :label="clearLabel"
      @mousedown.prevent
      @click="handleClear"
    >
      <CloseIcon />
    </IconButton>
  </span>
</template>

<script setup lang="ts">
import { computed, normalizeClass, normalizeStyle, ref, useAttrs, watch } from 'vue';

import { CloseIcon } from '@linnya/renderer-ui/icons';
import IconButton from '../../actions/ui/IconButton.vue';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';

defineOptions({
  inheritAttrs: false,
});

defineSlots<{
  /** 输入框内左侧的单个图标（例如搜索的放大镜）；尺寸由 size 决定，调用方不写宽高。 */
  icon?: () => unknown;
}>();

const props = withDefaults(
  defineProps<{
    readonly modelValue: string;
    readonly type?: 'text' | 'url' | 'email' | 'search' | 'password';
    readonly placeholder?: string;
    readonly disabled?: boolean;
    readonly size?: 'default' | 'compact';
    readonly bordered?: boolean;
    readonly clearable?: boolean;
    /** 业务 owner 只能通过自己的 class 扩展原生 input，不得命中 package 内部 selector。 */
    readonly controlClass?: string;
  }>(),
  {
    type: 'text',
    placeholder: '',
    disabled: false,
    size: 'default',
    bordered: true,
    clearable: false,
    controlClass: '',
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'change-value': [value: string];
}>();

const attrs = useAttrs();
const { sharedComponentMessage } = useSharedComponentLocalization();
const inputRef = ref<HTMLInputElement | null>(null);
const draftValue = ref(props.modelValue);
const clearLabel = computed(() => sharedComponentMessage('shared.textInput.clear'));

const rootClass = computed(() => normalizeClass(attrs.class));
const rootStyle = computed(() => normalizeStyle(attrs.style));
const inputAttrs = computed(() => {
  const restAttrs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (key !== 'class' && key !== 'style') {
      restAttrs[key] = value;
    }
  }
  return restAttrs;
});

function handleInput(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  draftValue.value = event.target.value;
  emit('update:modelValue', draftValue.value);
}

function handleChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  draftValue.value = event.target.value;
  emit('change-value', draftValue.value);
}

function handleClear(): void {
  draftValue.value = '';
  emit('update:modelValue', '');
  emit('change-value', '');
  inputRef.value?.focus();
}

watch(
  () => props.modelValue,
  nextValue => {
    if (nextValue !== draftValue.value) {
      draftValue.value = nextValue;
    }
  }
);

defineExpose({
  focus: () => inputRef.value?.focus(),
  select: () => inputRef.value?.select(),
});
</script>
