<!--
 * 段落右侧的评论入口：平时悬停才出现，点它写一条；评论收成图标时，有评论的段落常驻显示条数，
 * 点它看这一段的评论。用原生 button，键盘能聚焦，读屏能读出条数或“添加批注”。
-->
<template>
  <button
    ref="handleRef"
    type="button"
    class="annotation-handle"
    :class="{ 'is-pinned': count > 0, 'is-open': isOpen, 'has-count': count >= 2 }"
    data-annotation-handle="true"
    contenteditable="false"
    :aria-label="label"
    :aria-expanded="opensPopover ? isOpen : undefined"
    @click.prevent.stop="blockId && comments?.activateHandle(blockId)"
  >
    <component
      :is="count > 0 ? CommentIcon : CommentAddIcon"
      class="annotation-icon"
      aria-hidden="true"
    />
    <span
      v-if="count >= 2"
      class="annotation-handle__count"
      aria-hidden="true"
    >{{ count }}</span>
    <span v-if="needsUser" class="annotation-handle__alert" aria-hidden="true" />
  </button>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, shallowRef, watch } from 'vue';
import { CommentAddIcon, CommentIcon } from '@linnya/renderer-ui/icons';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { EDITOR_COMMENTS_KEY } from '../definitions/editorComments';

const props = defineProps<{ readonly blockId: string | null }>();

const { editorMessage } = useEditorLocalization();
const comments = inject(EDITOR_COMMENTS_KEY, null);
const handleRef = shallowRef<HTMLButtonElement | null>(null);

// 排成一列时评论就在旁边，图标只用来再写一条，不显示条数。
const count = computed(() => (
  comments?.surface.value.icons && props.blockId ? comments.threadsByBlock.value.get(props.blockId)?.length ?? 0 : 0
));
// 卡片收着时，Agent 在等用户这件事只能从图标上看出来。
const needsUser = computed(() => count.value > 0 && !!props.blockId && !!comments?.threadsByBlock.value.get(props.blockId)
  ?.some(({ id }) => comments.agentRuns.value?.get(id)?.status === 'needs_user'));
const opensPopover = computed(() => count.value > 0 && !!comments?.surface.value.popover);
const isOpen = computed(() => !!props.blockId && comments?.popoverBlockId.value === props.blockId);
const labelKey = computed(() => {
  if (count.value === 0) return 'editor.annotation.handle.add';
  return count.value === 1 ? 'editor.annotation.handle.one' : 'editor.annotation.handle.many';
});
const label = computed(() => {
  const text = editorMessage(labelKey.value, { count: count.value });
  return needsUser.value ? editorMessage('editor.annotation.handle.needsUser', { label: text }) : text;
});

// 弹出卡片对齐的是图标本身；同一段的图标可能因换挂载点重建，按元素登记与注销。
let unregisterHandle: (() => void) | undefined;
watch([() => props.blockId, handleRef], ([blockId, element]) => {
  unregisterHandle?.();
  unregisterHandle = blockId && element ? comments?.registerHandle(blockId, element) : undefined;
}, { immediate: true, flush: 'post' });
onBeforeUnmount(() => unregisterHandle?.());
</script>
