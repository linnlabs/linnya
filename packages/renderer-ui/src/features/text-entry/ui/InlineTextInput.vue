<template>
  <textarea
    v-if="multiline"
    ref="inputRef"
    rows="1"
    class="linnya-inline-input linnya-inline-input--multiline"
    :class="`linnya-inline-input--${variant}`"
    :value="modelValue"
    :placeholder="placeholder"
    @input="handleInput"
    @keydown="handleKeydown"
    @focus="settled = false"
    @blur="handleBlur"
    @pointerdown.stop
    @click.stop
  />
  <input
    v-else
    ref="inputRef"
    class="linnya-inline-input"
    :class="`linnya-inline-input--${variant}`"
    type="text"
    :value="modelValue"
    :placeholder="placeholder"
    @input="handleInput"
    @keydown="handleKeydown"
    @focus="settled = false"
    @blur="handleBlur"
    @pointerdown.stop
    @click.stop
  />
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import type { InlineTextInputVariant } from '../definitions/inlineTextInput';
import { applyTextareaAutoResize } from '../functions/applyTextareaAutoResize';

/**
 * 就地编辑框：在原文字的位置改一段短文本（重命名、连线标签、记录标题等）。回车与失焦提交，Esc 取消；
 * 输入法组字时的回车与 Esc 留给输入法。键盘事件不再冒泡，宿主快捷键不会在编辑中触发。
 */
const props = withDefaults(
  defineProps<{
    readonly modelValue: string;
    /** inline 嵌在列表行里，与被替换的文字对齐；floating 浮在画布等内容上，随文字伸缩并带浮层阴影。 */
    readonly variant?: InlineTextInputVariant;
    readonly placeholder?: string;
    /** 挂载即聚焦并全选；打开前需要等菜单等收起焦点的宿主可关掉，再调用暴露的 focus/select。 */
    readonly autofocus?: boolean;
    /** 允许文本按容器宽度自动折行增高（用于可能折行的标题原位重命名）；不允许主动换行，Shift+Enter 既不换行也不提交。 */
    readonly multiline?: boolean;
  }>(),
  { variant: 'inline', placeholder: '', autofocus: true, multiline: false }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  commit: [value: string];
  cancel: [];
}>();

const inputRef = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
/**
 * 一次编辑只结束一次：回车提交后宿主卸载或移走焦点触发的失焦不再重复提交。
 * 宿主保存失败而保留编辑框时，用户再改字或重新聚焦即可再次提交。
 */
const settled = ref(false);

function stripLineBreaks(value: string): string {
  return value.replace(/[\r\n]+/g, '');
}

function readCurrentValue(): string {
  const raw = inputRef.value?.value ?? props.modelValue;
  return props.multiline ? stripLineBreaks(raw) : raw;
}

function syncTextareaHeight(): void {
  if (!props.multiline) return;
  const el = inputRef.value;
  if (!(el instanceof HTMLTextAreaElement)) return;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')) {
    return;
  }
  applyTextareaAutoResize(el);
}

function finish(kind: 'commit' | 'cancel'): void {
  if (settled.value) return;
  settled.value = true;
  if (kind === 'commit') emit('commit', readCurrentValue());
  else emit('cancel');
}

function handleInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
  settled.value = false;
  if (props.multiline && target instanceof HTMLTextAreaElement) {
    const sanitized = stripLineBreaks(target.value);
    if (sanitized !== target.value) {
      const start = target.selectionStart;
      const before = start === null ? '' : stripLineBreaks(target.value.slice(0, start));
      target.value = sanitized;
      if (start !== null) target.setSelectionRange(before.length, before.length);
    }
    syncTextareaHeight();
    emit('update:modelValue', sanitized);
    return;
  }
  emit('update:modelValue', target.value);
}

function handleKeydown(event: KeyboardEvent): void {
  event.stopPropagation();
  // macOS Chromium 的组字回车仍报 key=Enter，只能靠 isComposing / 229 区分。
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (props.multiline && event.shiftKey) return;
    finish('commit');
  } else if (event.key === 'Escape') {
    event.preventDefault();
    finish('cancel');
  }
}

function handleBlur(): void {
  finish('commit');
}

function focus(): void {
  inputRef.value?.focus();
}

function select(): void {
  inputRef.value?.select();
}

watch(
  () => [props.modelValue, props.multiline] as const,
  () => {
    void nextTick(syncTextareaHeight);
  }
);

onMounted(() => {
  syncTextareaHeight();
  if (!props.autofocus) return;
  focus();
  select();
});

defineExpose({ focus, select });
</script>
