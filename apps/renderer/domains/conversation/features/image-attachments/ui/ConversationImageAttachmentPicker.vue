<template>
  <!-- 使用平台 IconButton 自持按钮与图标尺寸，避免在消息编辑框等非输入底栏容器中缺少底栏变量而导致 SVG 失控放大。 -->
  <IconButton
    v-if="showTrigger"
    class="conversation-image-attachment-picker"
    :label="title"
    :disabled="disabled"
    size="sm"
    @click="openPicker"
  >
    <ImageIcon />
  </IconButton>
  <input
    ref="inputRef"
    class="conversation-image-attachment-picker__input"
    type="file"
    accept="image/jpeg,image/png,image/webp"
    multiple
    tabindex="-1"
    aria-hidden="true"
    @change="handleChange"
  >
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { IconButton } from '@linnya/renderer-ui';
import { ImageIcon } from '@linnya/renderer-ui/icons';
import type { ConversationImageAttachmentPickerHandle } from '../definitions/conversationImageAttachmentPicker';

const props = withDefaults(defineProps<{
  readonly disabled: boolean;
  readonly title: string;
  readonly showTrigger?: boolean;
}>(), {
  showTrigger: true,
});

const emit = defineEmits<{
  filesSelected: [files: readonly File[]];
}>();

const inputRef = ref<HTMLInputElement | null>(null);

function openPicker(): void {
  if (!props.disabled) inputRef.value?.click();
}

defineExpose<ConversationImageAttachmentPickerHandle>({ openPicker });

function handleChange(event: Event): void {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement)) return;
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (files.length > 0) emit('filesSelected', files);
}
</script>
