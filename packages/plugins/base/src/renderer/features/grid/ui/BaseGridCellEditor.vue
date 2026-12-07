<script setup lang="ts">
import { applyTextareaAutoResize } from '@linnya/renderer-ui';
import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import type { BaseGridRowHeight } from '../definitions/gridTypes';
import {
  shouldBlockEditKeyForIme,
  type GridEditCommitReason,
} from '../functions/cellEditors';

const props = withDefaults(
  defineProps<{
    draft: string;
    inputMode: 'text' | 'decimal';
    align: 'left' | 'right';
    errorMessage: string | null;
    submitting: boolean;
    fieldLabel: string;
    multiline?: boolean;
    rowHeight?: BaseGridRowHeight;
    maxEditorHeight?: number;
    openUpward?: boolean;
  }>(),
  {
    multiline: false,
    rowHeight: 36,
    maxEditorHeight: 240,
    openUpward: false,
  }
);

const emit = defineEmits<{
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  blurOutside: [event: FocusEvent];
}>();

const inputRef = shallowRef<HTMLInputElement | null>(null);
const textareaRef = shallowRef<HTMLTextAreaElement | null>(null);
let isComposing = false;
let isUnmounting = false;

function resizeMultilineEditor(): void {
  const el = textareaRef.value;
  if (!props.multiline || !el) return;
  applyTextareaAutoResize(el, {
    minHeight: props.rowHeight,
    maxHeight: props.maxEditorHeight,
    scrollToBottomWhenCursorAtEnd: true,
  });
}

function onInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
  emit('update:draft', target.value);
  if (target instanceof HTMLTextAreaElement) {
    resizeMultilineEditor();
  }
}

function onCompositionStart(): void {
  isComposing = true;
}

function onCompositionEnd(event: CompositionEvent): void {
  isComposing = false;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    emit('update:draft', target.value);
    if (target instanceof HTMLTextAreaElement) {
      resizeMultilineEditor();
    }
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
    // 多行编辑器里 Shift+Enter 用于插入换行，纯 Enter 确认提交并下移。
    if (props.multiline && event.shiftKey) {
      return;
    }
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

watch(
  () => [props.draft, props.multiline, props.rowHeight, props.maxEditorHeight] as const,
  () => {
    if (!props.multiline) return;
    void nextTick(resizeMultilineEditor);
  }
);

onMounted(() => {
  const el = props.multiline ? textareaRef.value : inputRef.value;
  if (!el) return;
  el.focus({ preventScroll: true });
  const end = el.value.length;
  el.setSelectionRange(end, end);
  if (props.multiline) {
    resizeMultilineEditor();
  }
});

onBeforeUnmount(() => {
  isUnmounting = true;
});
</script>

<template>
  <div
    class="base-grid__editor-shell"
    :class="{
      'base-grid__editor-shell--invalid': Boolean(errorMessage),
      'base-grid__editor-shell--multiline': multiline,
      'base-grid__editor-shell--multiline-upward': multiline && openUpward,
    }"
    @mousedown.stop
  >
    <textarea
      v-if="multiline"
      ref="textareaRef"
      class="base-grid__editor-textarea"
      rows="1"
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
    <input
      v-else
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
