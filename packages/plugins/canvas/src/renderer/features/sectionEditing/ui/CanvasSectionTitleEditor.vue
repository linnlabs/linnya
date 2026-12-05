<template>
  <InlineTextInput
    v-if="draft && style"
    ref="input"
    :key="draft.id"
    class="canvas-section-title-input"
    variant="inline"
    :style="style"
    :model-value="draft.value"
    :placeholder="t('canvas.card.section')"
    :aria-label="t('canvas.section.titleInput')"
    @update:model-value="editing.state.update"
    @commit="commit"
    @cancel="cancel"
  />
</template>
<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { InlineTextInput } from '@linnya/renderer-ui';
import {
  CANVAS_SECTION_PADDING,
  readCanvasSectionPalette,
  type CanvasCamera,
} from '@plugin/canvas/shared';
import { canvasText as t } from '../../localization';
import type { CanvasSectionEditing } from '../orchestration/createCanvasSectionEditing';

const props = defineProps<{
  editing: CanvasSectionEditing;
  camera: CanvasCamera;
  run: (action: () => Promise<unknown>) => Promise<void>;
}>();
const emit = defineEmits<{ 'focus-canvas': [] }>();
const draft = computed(() => props.editing.state.draft.value);
const input = ref<InstanceType<typeof InlineTextInput> | null>(null);
/**
 * 原标题仍由画布画在输入框底下，靠输入框的底色盖住。输入框跟着文字变窄后，删字会让原标题从右边露出来，
 * 所以记下刚开始编辑时（内容就是原标题）输入框的宽度，换算成画布单位；编辑期间不窄于它。
 */
const coverWidth = shallowRef(0);
watch(
  () => draft.value?.id,
  async id => {
    coverWidth.value = 0;
    if (!id) return;
    await nextTick();
    const element: unknown = input.value?.$el;
    if (element instanceof HTMLElement)
      coverWidth.value = element.getBoundingClientRect().width / props.camera.zoom;
  },
  { immediate: true }
);
const css = (value: number) => `#${value.toString(16).padStart(6, '0')}`;
/**
 * 编辑框压在分区标题原位：同样的左内边距、字号随缩放，底色取分区染纸色盖住原标题。
 * 宽度随标题文字伸缩（样式里的 field-sizing），最宽到分区内沿，不再横贯整个分区；最窄不小于盖住原标题所需的宽度。
 */
const style = computed(() => {
  const value = draft.value,
    section = value ? props.editing.read(value.id) : undefined;
  if (!section) return null;
  const { zoom, x, y } = props.camera,
    palette = readCanvasSectionPalette(section.color, props.editing.readDark());
  return {
    left: `${(section.x + CANVAS_SECTION_PADDING - 4) * zoom + x}px`,
    top: `${(section.y + 10) * zoom + y}px`,
    width: 'auto',
    minWidth: `${Math.max(120, coverWidth.value * zoom)}px`,
    maxWidth: `${Math.max(120, (section.width - CANVAS_SECTION_PADDING * 2 + 8) * zoom)}px`,
    height: `${28 * zoom}px`,
    fontSize: `${15 * zoom}px`,
    background: css(palette.fill),
    color: css(palette.title),
  };
});
function commit(value: string) {
  void props.run(() => props.editing.save(value));
  emit('focus-canvas');
}
function cancel() {
  props.editing.cancel();
  emit('focus-canvas');
}
</script>
