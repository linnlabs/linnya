<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef } from 'vue';
import {
  shouldBlockEditKeyForIme,
  type GridEditCommitReason,
} from '../functions/cellEditors';

const props = defineProps<{
  draft: string;
  inputMode: 'text' | 'decimal';
  align: 'left' | 'right';
  errorMessage: string | null;
  submitting: boolean;
  fieldLabel: string;
}>();

const emit = defineEmits<{
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  blurOutside: [event: FocusEvent];
}>();

const inputRef = shallowRef<HTMLInputElement | null>(null);
let isComposing = false;
let isUnmounting = false;

function onInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  emit('update:draft', target.value);
}

function onCompositionStart(): void {
  isComposing = true;
}

function onCompositionEnd(event: CompositionEvent): void {
  isComposing = false;
  const target = event.target;
  if (target instanceof HTMLInputElement) {
    emit('update:draft', target.value);
  }
}

function onKeydown(event: KeyboardEvent): void {
  event.stopPropagation();
  if (
    shouldBlockEditKeyForIme(
      { isComposing: event.isComposing, key: event.key, keyCode: event.keyCode },
      isComposing
    )
  ) {
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    emit('commit', 'enter');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    emit('commit', event.shiftKey ? 'shiftTab' : 'tab');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

function onBlur(event: FocusEvent): void {
  // 滚动回收 DOM 或输入法组合期间不中断编辑态，保证草稿不丢。
  if (isUnmounting || isComposing || props.submitting) return;
  emit('blurOutside', event);
}

onMounted(() => {
  const el = inputRef.value;
  if (!el) return;
  el.focus({ preventScroll: true });
  const end = el.value.length;
  el.setSelectionRange(end, end);
});

onBeforeUnmount(() => {
  isUnmounting = true;
});
</script>

<template>
  <div
    class="base-grid__editor-shell"
    :class="{ 'base-grid__editor-shell--invalid': Boolean(errorMessage) }"
    @mousedown.stop
  >
    <input
      ref="inputRef"
      class="base-grid__editor-input"
      :class="{ 'base-grid__editor-input--numeric': align === 'right' }"
      type="text"
      :inputmode="inputMode"
      :value="draft"
      :disabled="submitting"
      :aria-label="fieldLabel"
      :aria-invalid="errorMessage ? 'true' : undefined"
      :title="errorMessage ?? undefined"
      @input="onInput"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @keydown="onKeydown"
      @blur="onBlur"
    />
    <span
      v-if="errorMessage"
      class="base-grid__editor-error"
      role="alert"
    >
      {{ errorMessage }}
    </span>
  </div>
</template>
