<template>
  <DropdownPanel
    :show="creation.picker.open.value"
    inset="list"
    class="canvas-floating-panel canvas-document-picker"
    role="dialog"
    :aria-label="t('canvas.picker.label')"
    @pointerdown.stop
    @keydown.stop="keydown"
  >
    <div class="canvas-panel-header">
      <CustomTextInput
        ref="input"
        class="canvas-panel-input"
        type="search"
        size="compact"
        :model-value="text"
        :aria-label="t('canvas.picker.search')"
        :placeholder="t('canvas.picker.placeholder')"
        @update:model-value="query"
      />
      <IconButton :label="t('canvas.picker.close')" size="sm" @click="close">
        <CloseIcon />
      </IconButton>
    </div>
    <SkeletonRows
      v-if="creation.picker.loading.value"
      :rows="4"
      size="lg"
      :label="t('canvas.picker.loading')"
    />
    <PopoverText
      v-if="creation.picker.error.value"
      kind="note"
      as="p"
      class="canvas-panel-error"
      role="alert"
    >
      {{ creation.picker.error.value }}
    </PopoverText>
    <PopoverList ref="list" as="ol" class="canvas-panel-list">
      <li
        v-for="(candidate, index) in creation.picker.candidates.value"
        :key="candidate.documentId"
      >
        <PopoverRow
          class="canvas-panel-row"
          :label="candidate.title"
          :description="canvasDocumentFolder(candidate.path) || undefined"
          :highlighted="activeIndex === index"
          :aria-current="activeIndex === index ? 'true' : undefined"
          @mousemove="activeIndex = index"
          @click="choose(candidate.documentId)"
        />
      </li>
    </PopoverList>
  </DropdownPanel>
</template>
<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import {
  CustomTextInput,
  DropdownPanel,
  IconButton,
  PopoverList,
  PopoverRow,
  PopoverText,
  SkeletonRows,
} from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { canvasText as t } from '../../localization';
import { canvasDocumentFolder } from '../functions/canvasDocumentFolder';
import type { createCanvasCardCreation } from '../orchestration/createCanvasCardCreation';
const props = defineProps<{ creation: ReturnType<typeof createCanvasCardCreation> }>();
const emit = defineEmits<{ close: [] }>();
const list = ref<InstanceType<typeof PopoverList> | null>(null);
// activeIndex 是回车会选的那一项。鼠标真的移动才改高亮：指针停着、列表自己打开或刷新时浏览器会补发 mouseenter，直接回车就选错。所以模板里用 mousemove。
const input = ref<InstanceType<typeof CustomTextInput> | null>(null),
  text = ref(''),
  activeIndex = ref(0);
watch(props.creation.picker.open, async open => {
  if (!open) return;
  text.value = '';
  activeIndex.value = 0;
  await nextTick();
  input.value?.focus();
});
watch(
  () => props.creation.picker.candidates.value.length,
  length => {
    activeIndex.value = length > 0 ? Math.min(activeIndex.value, length - 1) : 0;
  }
);
const close = () => {
  props.creation.picker.close();
  emit('close');
};
const choose = async (documentId: string) => {
  await props.creation.addDocument(documentId);
  emit('close');
};
const query = (value: string) => {
  text.value = value;
  activeIndex.value = 0;
  if (list.value?.element) list.value.element.scrollTop = 0;
  void props.creation.query(value);
};
/** 只在键盘移动时滚：鼠标改高亮时那一项本来就看得见。 */
const moveHighlight = async (index: number) => {
  activeIndex.value = index;
  await nextTick();
  list.value?.element?.children[index]?.scrollIntoView({ block: 'nearest' });
};
const keydown = (event: KeyboardEvent) => {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return;
  }
  const candidates = props.creation.picker.candidates.value;
  if (!candidates.length) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    void moveHighlight((activeIndex.value + 1) % candidates.length);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    void moveHighlight((activeIndex.value - 1 + candidates.length) % candidates.length);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const selected = candidates[activeIndex.value];
    if (selected) void choose(selected.documentId);
  }
};
</script>
