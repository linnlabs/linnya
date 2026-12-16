<script setup lang="ts">
import {
  BaseButton,
  applyTextareaAutoResize,
  rendererUiOverlayLayer,
  useAnchoredPosition,
} from '@linnya/renderer-ui';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridRowHeight } from '../definitions/gridTypes';
import {
  shouldBlockEditKeyForIme,
  type GridEditCommitReason,
  type GridEditConflict,
} from '../functions/cellEditors';
import BaseGridConflictPanel from './BaseGridConflictPanel.vue';

let editorErrorIdSeq = 0;
const editorErrorId = `base-grid-editor-error-${++editorErrorIdSeq}`;

const props = withDefaults(
  defineProps<{
    draft: string;
    inputMode: 'text' | 'decimal';
    align: 'left' | 'right';
    errorMessage: string | null;
    conflict?: GridEditConflict | null;
    /** 错误来自“不允许重复”时为 true，错误说明后面给出打开占用记录的入口。 */
    hasUniqueConflict?: boolean;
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
    hasUniqueConflict: false,
    multiline: false,
    rowHeight: 36,
    maxEditorHeight: 240,
    openUpward: false,
    layout: 'cell',
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
  blurOutside: [event: FocusEvent];
  openConflictRecord: [];
}>();

const shellRef = ref<HTMLDivElement | null>(null);
const conflictLayerRef = ref<HTMLDivElement | null>(null);
const inputRef = shallowRef<HTMLInputElement | null>(null);
const textareaRef = shallowRef<HTMLTextAreaElement | null>(null);
const conflictOpen = computed(() => Boolean(props.conflict));
const { style: conflictAnchoredStyle } = useAnchoredPosition({
  anchor: shellRef,
  floating: conflictLayerRef,
  open: conflictOpen,
  placement: computed(() => ({
    side: props.openUpward ? ('top' as const) : ('bottom' as const),
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});
const conflictLayerStyle = computed<CSSProperties>(() => ({
  ...conflictAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));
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
  if (
    nextTarget instanceof Node &&
    (shellRef.value?.contains(nextTarget) || conflictLayerRef.value?.contains(nextTarget))
  ) {
    return;
  }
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
      :aria-describedby="errorMessage && !conflict ? editorErrorId : undefined"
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
      :aria-describedby="errorMessage && !conflict ? editorErrorId : undefined"
      @input="onInput"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @keydown="onKeydown"
      @blur="onBlur"
    />
    <span
      v-if="errorMessage && !conflict"
      :id="editorErrorId"
      class="base-grid__editor-error"
      :class="{ 'base-grid__editor-error--actionable': hasUniqueConflict }"
      role="alert"
    >
      {{ errorMessage }}
      <!-- 按下时不让输入框失焦：失焦会按提交处理，输入的内容要原样留着。 -->
      <BaseButton
        v-if="hasUniqueConflict"
        variant="plain"
        tone="accent"
        size="sm"
        class="base-grid__conflict-open"
        data-open-unique-conflict="true"
        @mousedown.prevent
        @click="emit('openConflictRecord')"
      >
        {{ formatGridMessage(translate, 'base.grid.edit.openUniqueConflict') }}
      </BaseButton>
    </span>
    <Teleport to="body">
      <div
        v-if="conflict"
        ref="conflictLayerRef"
        class="base-grid__conflict-layer"
        :style="conflictLayerStyle"
        @mousedown.stop
        @keydown.esc.stop.prevent="emit('cancel')"
      >
        <BaseGridConflictPanel
          :conflict="conflict"
          :draft="draft"
          :show-draft="true"
          :submitting="submitting"
          variant="floating"
          :translate="translate"
          @use-latest="emit('resolveConflictUseLatest')"
          @use-mine="emit('resolveConflictUseMine')"
        />
      </div>
    </Teleport>
  </div>
</template>
