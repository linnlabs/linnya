<template>
  <DropdownPanel
    :show="state.cardId.value !== null"
    inset="content"
    class="canvas-floating-panel canvas-conversion-panel"
    role="dialog"
    :aria-label="t('canvas.convert.label')"
    @pointerdown.stop
    @keydown.stop="keydown"
  >
    <div class="canvas-panel-header canvas-conversion-header">
      <PopoverText kind="title" as="h2">{{ t('canvas.convert.label') }}</PopoverText>
      <IconButton :label="t('canvas.convert.cancel')" size="sm" @click="cancel">
        <CloseIcon />
      </IconButton>
    </div>
    <div class="canvas-conversion-field">
      <span class="canvas-conversion-field-label">{{ t('canvas.convert.name') }}</span>
      <CustomTextInput
        ref="input"
        :model-value="state.name.value"
        :aria-label="t('canvas.convert.name')"
        @update:model-value="conversion.setName"
      />
    </div>
    <div class="canvas-conversion-field">
      <span class="canvas-conversion-field-label">{{ t('canvas.convert.folder') }}</span>
      <CustomSelect
        :model-value="state.folderId.value"
        :options="folders"
        :disabled="state.loading.value"
        :placeholder="t('canvas.convert.loadingFolders')"
        :trigger-aria-label="t('canvas.convert.folder')"
        option-label-overflow="ellipsis"
        options-max-height="240px"
        show-selected-checkmark
        use-portal-to-body
        @update:model-value="conversion.setFolder"
      />
    </div>
    <PopoverText kind="note" as="p">{{ t('canvas.convert.hint') }}</PopoverText>
    <PopoverText
      v-if="state.error.value"
      kind="note"
      as="p"
      class="canvas-panel-error canvas-conversion-error"
      role="alert"
    >
      {{ state.error.value }}
    </PopoverText>
    <div class="canvas-conversion-actions">
      <BaseButton variant="secondary" @click="cancel">
        {{ t('canvas.convert.cancel') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        :disabled="state.loading.value || state.saving.value"
        @click="submit"
      >
        {{ t('canvas.convert.save') }}
      </BaseButton>
    </div>
  </DropdownPanel>
</template>
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  DropdownPanel,
  IconButton,
  PopoverText,
} from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { canvasText as t } from '../../localization';
import type { CanvasDocumentConversion } from '../orchestration/createCanvasDocumentConversion';
const props = defineProps<{ conversion: CanvasDocumentConversion }>();
// 保存交给页面执行：失败统一进状态区，送达未知也走画布的重试确认；取消后焦点还给画布。
const emit = defineEmits<{ submit: []; close: [] }>();
const state = props.conversion.state;
const input = ref<InstanceType<typeof CustomTextInput> | null>(null);
const folders = computed(() =>
  state.folders.value.map(folder => ({ value: folder.id, text: folder.label }))
);
// 打开时全选预填名称：多数人要么直接保存，要么整段改掉。
watch(state.cardId, async (id, previous) => {
  if (!id || id === previous) return;
  await nextTick();
  input.value?.focus();
  input.value?.select();
});
// 保存失败（多半是重名）时把焦点放回名称框：按钮在保存中被禁用会丢焦点，用户接着要改的是名字。
watch(state.error, async error => {
  if (!error || state.cardId.value === null) return;
  await nextTick();
  input.value?.focus();
});
const submit = () => emit('submit');
const cancel = () => {
  props.conversion.cancel();
  emit('close');
};
const keydown = (event: KeyboardEvent) => {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    cancel();
  } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
    event.preventDefault();
    submit();
  }
};
</script>
