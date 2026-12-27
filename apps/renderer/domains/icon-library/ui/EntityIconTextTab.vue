<!-- 文字头像页：输入 1–2 个用户看到的字或表情；清空恢复默认首字。 -->
<template>
  <div class="entity-icon-picker__text-tab">
    <CustomTextInput
      ref="inputRef"
      :model-value="displayValue"
      size="compact"
      :placeholder="iconLibraryMessage('iconLibrary.picker.textPlaceholder')"
      :aria-label="iconLibraryMessage('iconLibrary.picker.textLabel')"
      data-testid="entity-icon-text-input"
      @update:model-value="handleInput"
      @compositionstart="composing = true"
      @compositionend="handleCompositionEnd"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { CustomTextInput } from '@linnya/renderer-ui';
import { truncateEntityIconText } from '../functions/iconTextGraphemes';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';

const props = defineProps<{
  readonly text: string;
}>();

const emit = defineEmits<{
  'update:text': [value: string];
}>();

const { iconLibraryMessage } = useIconLibraryLocalization();
const inputRef = ref<InstanceType<typeof CustomTextInput> | null>(null);
const composing = ref(false);
const displayValue = ref(props.text);

watch(() => props.text, (next) => {
  if (!composing.value && next !== displayValue.value) {
    displayValue.value = next;
  }
});

function commitValue(raw: string): void {
  const truncated = truncateEntityIconText(raw);
  displayValue.value = truncated;
  emit('update:text', truncated);
}

function handleInput(raw: string): void {
  displayValue.value = raw;
  // 输入法组字中不截断，等组字结束后再按用户可见字数截断。
  if (composing.value) return;
  commitValue(raw);
}

function handleCompositionEnd(): void {
  composing.value = false;
  commitValue(displayValue.value);
}

onMounted(() => {
  inputRef.value?.focus();
});
</script>
