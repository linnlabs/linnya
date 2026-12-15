<template>
  <Teleport to="body">
    <Transition name="source-selection-prompt-pop">
      <form
        ref="formRef"
        v-if="position && targets.length > 0"
        class="source-selection-prompt"
        :style="promptStyle"
        @submit.prevent="submit"
        @pointerdown.stop
        @pointermove.stop
        @pointerup.stop
        @keydown.stop
      >
        <span class="source-selection-prompt__icon-mark">
          <LinnyaIcon class="source-selection-prompt__linnya-icon" />
        </span>
        <span class="source-selection-prompt__count">{{ targetLabel }}</span>
        <textarea
          ref="textareaRef"
          v-model="instruction"
          class="source-selection-prompt__textarea"
          autocomplete="off"
          :disabled="disabled"
          :placeholder="message('slides.aiPrompt.placeholder')"
          rows="1"
          @input="resizeTextarea"
          @keydown="handleTextareaKeydown"
        />
        <span class="source-selection-prompt__buttons">
          <button
            class="source-selection-prompt__button source-selection-prompt__cancel"
            type="button"
            :title="message('slides.aiPrompt.cancel')"
            :aria-label="message('slides.aiPrompt.cancel')"
            @click="cancel"
          >
            <CloseIcon class="source-selection-prompt__icon" />
          </button>
          <button
            class="source-selection-prompt__button source-selection-prompt__submit"
            type="submit"
            :disabled="disabled || instruction.trim().length === 0"
            :title="message('slides.aiPrompt.send')"
            :aria-label="message('slides.aiPrompt.send')"
          >
            <EnterIcon class="source-selection-prompt__icon" />
          </button>
        </span>
      </form>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { applyTextareaAutoResize } from '@linnya/renderer-ui';
import {
  CloseIcon,
  EnterIcon,
  LinnyaIcon,
} from '@linnya/renderer-ui/icons';
import type { SourceSelectableElement } from '../definitions/sourceSelectionTypes';
import { resolveStageSurfacePosition, type StageSurfaceSize } from '../../../shared/stageSurfacePlacement';
import type { SourceSelectionPromptAnchor } from '../functions/sourceSelectionPromptAnchor';
import { useSourceSelectionMessages } from './useSourceSelectionMessages';

const message = useSourceSelectionMessages();
const props = defineProps<{
  targets: readonly SourceSelectableElement[];
  anchor: SourceSelectionPromptAnchor | null;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  submit: [instruction: string];
  cancel: [];
}>();

const instruction = ref('');
const formRef = ref<HTMLFormElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);

const targetLabel = computed(() => props.targets.length === 1
  ? message('slides.aiPrompt.oneElement')
  : message('slides.aiPrompt.elementCount', { count: props.targets.length }));

// 首帧按样式表的常见尺寸摆放，挂载后立即按实际尺寸重算（多行输入会长高）。
const surfaceSize = shallowRef<StageSurfaceSize>({ width: 420, height: 40 });
const position = computed(() => props.anchor
  ? resolveStageSurfacePosition(props.anchor, surfaceSize.value, 'below')
  : null);
const promptStyle = computed(() => {
  const anchor = props.anchor;
  if (!anchor || !position.value) {
    return {};
  }
  return {
    left: `${anchor.stageOrigin.left + position.value.left}px`,
    top: `${anchor.stageOrigin.top + position.value.top}px`,
    maxWidth: `${anchor.viewport.width - 16}px`,
  };
});

function measure(): void {
  const form = formRef.value;
  // 用布局尺寸：入场位移不影响结果。
  if (!form || form.offsetWidth === 0) return;
  if (form.offsetWidth !== surfaceSize.value.width || form.offsetHeight !== surfaceSize.value.height) {
    surfaceSize.value = { width: form.offsetWidth, height: form.offsetHeight };
  }
}
const sizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
watch(formRef, form => {
  sizeObserver?.disconnect();
  if (form) sizeObserver?.observe(form);
  measure();
}, { flush: 'post' });
onBeforeUnmount(() => sizeObserver?.disconnect());

function submit(): void {
  const value = instruction.value.trim();
  if (props.disabled || value.length === 0) {
    return;
  }
  emit('submit', value);
  instruction.value = '';
}

function cancel(): void {
  instruction.value = '';
  emit('cancel');
}

function handleTextareaKeydown(event: KeyboardEvent): void {
  if (event.isComposing) {
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submit();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    cancel();
  }
}

function resizeTextarea(): void {
  const textarea = textareaRef.value;
  if (!textarea) {
    return;
  }
  applyTextareaAutoResize(textarea, { maxHeight: 92 });
}

function handleDocumentPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (target instanceof Node && formRef.value?.contains(target)) {
    return;
  }
  cancel();
}

let focusedTargets = '';
watch(
  [textareaRef, () => props.targets.map((target) => target.elementId).join('\u0000')],
  ([textarea, targets]) => {
    if (!textarea || !targets || props.disabled) return;
    resizeTextarea();
    // 选区滚出舞台时输入框收起、滚回来重新挂载：只有焦点没被别处拿走时才还给它，不抢走正在别处输入的焦点。
    if (targets === focusedTargets && document.activeElement !== document.body) return;
    focusedTargets = targets;
    textarea.focus();
  },
  { flush: 'post' },
);

// 打开浮层的按压已经过 document 捕获阶段。只在表单挂载期间监听，关闭后不能再补挂。
watch(formRef, (form, _previous, onCleanup) => {
  if (!form) return;
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  onCleanup(() => document.removeEventListener('pointerdown', handleDocumentPointerDown, true));
}, { flush: 'post' });
</script>
