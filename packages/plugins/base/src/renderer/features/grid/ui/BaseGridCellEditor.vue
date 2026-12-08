<script setup lang="ts">
import { BaseButton, applyTextareaAutoResize } from '@linnya/renderer-ui';
import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridRowHeight } from '../definitions/gridTypes';
import {
  shouldBlockEditKeyForIme,
  type GridEditCommitReason,
  type GridEditConflict,
} from '../functions/cellEditors';

const props = withDefaults(
  defineProps<{
    draft: string;
    inputMode: 'text' | 'decimal';
    align: 'left' | 'right';
    errorMessage: string | null;
    conflict?: GridEditConflict | null;
    submitting: boolean;
    fieldLabel: string;
    multiline?: boolean;
    rowHeight?: BaseGridRowHeight;
    maxEditorHeight?: number;
    openUpward?: boolean;
    /**
     * cell：嵌在定高格子里，多行时浮起盖住下方行；in-flow：放在会随内容增高的容器里（记录详情的字段与标题），
     * 原位增高推开下方内容，字号与行高继承所在位置。
     */
    layout?: 'cell' | 'in-flow';
    translate?: GridTranslateFn;
  }>(),
  {
    conflict: null,
    multiline: false,
    rowHeight: 36,
    maxEditorHeight: 240,
    openUpward: false,
    layout: 'cell',
    translate: defaultGridMessageTranslate,
  }
);

function tGrid(key: GridMessageKey): string {
  return formatGridMessage(props.translate, key);
}

const emit = defineEmits<{
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
  blurOutside: [event: FocusEvent];
}>();

const shellRef = shallowRef<HTMLDivElement | null>(null);
const inputRef = shallowRef<HTMLInputElement | null>(null);
const textareaRef = shallowRef<HTMLTextAreaElement | null>(null);
let isComposing = false;
let isUnmounting = false;

function resizeMultilineEditor(): void {
  const el = textareaRef.value;
  if (!props.multiline || !el) return;
  applyTextareaAutoResize(el, {
    // 原位增高时高度只跟内容走，与阅读态逐行一致；格子里至少铺满一行格高。
    minHeight: props.layout === 'in-flow' ? undefined : props.rowHeight,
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
    if (props.conflict) {
      return;
    }
    emit('commit', 'enter');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    if (props.conflict) {
      return;
    }
    emit('commit', event.shiftKey ? 'shiftTab' : 'tab');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

function onBlur(event: FocusEvent): void {
  // 焦点切到冲突面板按钮、滚动回收 DOM 或输入法组合期间不中断编辑态，保证草稿不丢。
  const nextTarget = event.relatedTarget;
  if (nextTarget instanceof Node && shellRef.value?.contains(nextTarget)) return;
  if (isUnmounting || isComposing || props.submitting || props.conflict) return;
  emit('blurOutside', event);
}

watch(
  () => [props.draft, props.multiline, props.rowHeight, props.maxEditorHeight] as const,
  () => {
    if (!props.multiline) return;
    void nextTick(resizeMultilineEditor);
  }
);

watch(
  () => props.submitting,
  (submitting, wasSubmitting) => {
    // 提交抛错或超时退回可重试态时，输入框由 disabled 恢复，自动归还焦点方便直接按键重试。
    if (!wasSubmitting || submitting || props.conflict) return;
    void nextTick(() => {
      const el = props.multiline ? textareaRef.value : inputRef.value;
      el?.focus({ preventScroll: true });
    });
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
    ref="shellRef"
    class="base-grid__editor-shell"
    :class="{
      'base-grid__editor-shell--invalid': Boolean(errorMessage),
      'base-grid__editor-shell--conflict': Boolean(conflict),
      'base-grid__editor-shell--multiline': multiline,
      'base-grid__editor-shell--multiline-upward': multiline && openUpward,
      'base-grid__editor-shell--in-flow': layout === 'in-flow',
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
      :aria-invalid="errorMessage || conflict ? 'true' : undefined"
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
      :aria-invalid="errorMessage || conflict ? 'true' : undefined"
      :title="errorMessage ?? undefined"
      @input="onInput"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @keydown="onKeydown"
      @blur="onBlur"
    />
    <span
      v-if="errorMessage && !conflict"
      class="base-grid__editor-error"
      role="alert"
    >
      {{ errorMessage }}
    </span>
    <div
      v-if="conflict"
      class="base-grid__conflict-panel"
      :class="{ 'base-grid__conflict-panel--upward': openUpward }"
      role="alert"
      data-conflict-panel="true"
    >
      <div class="base-grid__conflict-title">
        {{
          conflict.rowMissing
            ? tGrid('base.grid.conflict.titleMissing')
            : tGrid('base.grid.conflict.titleUpdated')
        }}
      </div>
      <div v-if="conflict.message" class="base-grid__conflict-message" data-conflict-message="true">
        {{ conflict.message }}
      </div>
      <div v-if="!conflict.rowMissing" class="base-grid__conflict-row">
        <span class="base-grid__conflict-label">{{ tGrid('base.grid.conflict.latestLabel') }}</span>
        <span class="base-grid__conflict-value" data-conflict-latest="true">
          {{ conflict.latestDisplay || tGrid('base.grid.conflict.emptyValue') }}
        </span>
      </div>
      <div class="base-grid__conflict-row">
        <span class="base-grid__conflict-label">{{ tGrid('base.grid.conflict.draftLabel') }}</span>
        <span class="base-grid__conflict-value" data-conflict-draft="true">
          {{ draft || tGrid('base.grid.conflict.emptyValue') }}
        </span>
      </div>
      <div class="base-grid__conflict-actions">
        <BaseButton
          v-if="!conflict.rowMissing"
          variant="primary"
          size="sm"
          :disabled="submitting"
          data-conflict-action="use-mine"
          @click="emit('resolveConflictUseMine')"
        >
          {{ tGrid('base.grid.conflict.useMine') }}
        </BaseButton>
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="submitting"
          data-conflict-action="use-latest"
          @click="emit('resolveConflictUseLatest')"
        >
          {{ tGrid('base.grid.conflict.useLatest') }}
        </BaseButton>
      </div>
    </div>
  </div>
</template>
