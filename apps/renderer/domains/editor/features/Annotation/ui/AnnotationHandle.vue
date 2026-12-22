<!--
 * AnnotationHandle.vue
 * 段落右侧的批注入口按钮：没有批注时是“添加批注”，有批注时显示状态与条数。
 *
 * 中文说明：
 * - 用原生 button，键盘能聚焦、Enter/空格触发，读屏能读出“3 条批注”或“添加批注”；
 * - 卡片模式下有批注的段落常驻显示，并作为卡片的对齐锚点登记到批注摆法状态；
 * - 点击后做什么由外层（小文档的 BlockChrome、大文档的 Host）决定，这里只负责呈现。
-->
<template>
  <button
    ref="handleRef"
    type="button"
    class="annotation-handle"
    :class="{
      'is-pinned': isPinned,
      'is-open': isOpen,
      'is-resolved': summary.status === 'resolved',
      'has-count': summary.count >= 2,
    }"
    data-annotation-handle="true"
    contenteditable="false"
    :aria-label="editorMessage(labelKey, { count: summary.count })"
    :aria-expanded="isPopoverMode ? isOpen : undefined"
    @click="emit('activate', $event)"
  >
    <component
      :is="currentIcon"
      class="annotation-icon"
      aria-hidden="true"
    />
    <span
      v-if="summary.count >= 2"
      class="annotation-handle__count"
      aria-hidden="true"
    >{{ summary.count }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, shallowRef, watch } from 'vue';
import { CommentAddIcon, CommentCheckmarkIcon, CommentIcon } from '@linnya/renderer-ui/icons';
import { ANNOTATION_PRESENTATION_KEY } from '../definitions/injectionKeys';
import {
  resolveAnnotationHandleLabelKey,
  summarizeAnnotationHandle,
  type AnnotationHandleSummaryInput,
} from '../functions/resolveAnnotationLayout';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';

const props = withDefaults(defineProps<{
  readonly blockId: string | null;
  readonly annotations?: readonly AnnotationHandleSummaryInput[];
}>(), {
  annotations: () => [],
});

const emit = defineEmits<{
  activate: [event: MouseEvent];
}>();

const { editorMessage } = useEditorLocalization();
const presentation = inject(ANNOTATION_PRESENTATION_KEY, null);
const handleRef = shallowRef<HTMLButtonElement | null>(null);

const summary = computed(() => summarizeAnnotationHandle(props.annotations));
const isPopoverMode = computed(() => presentation?.mode.value === 'popover');
// 列模式下批注就在旁边，点图标是再写一条，读屏要读出这个动作而不是条数。
const labelKey = computed(() => (
  isPopoverMode.value ? resolveAnnotationHandleLabelKey(summary.value) : 'editor.annotation.handle.add'
));
const isOpen = computed(() => !!props.blockId && presentation?.openBlockId.value === props.blockId);
// 卡片模式下批注列被收起，有批注的段落只能靠这个图标找到批注，所以常驻显示。
const isPinned = computed(() => isPopoverMode.value && (summary.value.count > 0 || isOpen.value));

const currentIcon = computed(() => {
  switch (summary.value.status) {
    case 'none':
      return CommentAddIcon;
    case 'resolved':
      return CommentCheckmarkIcon;
    default:
      return CommentIcon;
  }
});

// 卡片对齐的是图标本身；同一段的图标可能因水合、换挂载点重建，按元素登记与注销。
let unregisterHandle: (() => void) | null = null;
watch(
  [() => props.blockId, handleRef],
  ([blockId, element]) => {
    unregisterHandle?.();
    unregisterHandle = blockId && element && presentation ? presentation.registerHandle(blockId, element) : null;
  },
  { immediate: true, flush: 'post' }
);

onBeforeUnmount(() => {
  unregisterHandle?.();
  unregisterHandle = null;
});
</script>
