<!-- 正文右侧的评论列：每段一组，与段落顶端对齐，打开的那组不动、上下的让开。 -->
<template>
  <div
    class="editor-comment-column"
    :class="{ 'is-yielding': isYielding }"
    :style="{ left: `${left}px`, width: `${comments.columnWidth.value}px` }"
  >
    <div
      v-for="group in groups"
      :key="group.blockId"
      :ref="element => observeGroup(group.blockId, element)"
      class="editor-comment-column__group"
      :class="{ 'is-held': comments.heldBlockId.value === group.blockId }"
      :style="{ transform: `translateY(${group.top}px)` }"
      :data-block-id="group.blockId"
    >
      <BlockComments
        :block-id="group.blockId"
        :comments="comments"
        :controller="controller"
        :threads="comments.threadsByBlock.value.get(group.blockId) ?? []"
        surface="card"
        :expanded="expandedBlockIds.has(group.blockId)"
        @update:expanded="$event ? expandedBlockIds.add(group.blockId) : expandedBlockIds.delete(group.blockId)"
        @close="activeThreadId = null"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { shallowReactive } from 'vue';
import type { Editor } from '@tiptap/vue-3';
import type { DocumentCommentsController } from '@/domains/comments';
import type { EditorComments } from '../definitions/editorComments';
import BlockComments from './BlockComments.vue';
import { useCommentColumnLayout } from './useCommentColumnLayout';

const props = defineProps<{
  readonly editor: Editor;
  readonly layer: HTMLElement;
  readonly comments: EditorComments;
  readonly controller: DocumentCommentsController;
}>();

const { activeThreadId } = props.comments;
const expandedBlockIds = shallowReactive(new Set<string>());
const { left, groups, isYielding, observeGroup } = useCommentColumnLayout({ ...props, expandedBlockIds });
</script>
