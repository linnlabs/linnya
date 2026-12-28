<!-- 正文旁的评论挂在哪：放得下是右侧一列，放不下或只看图标时是弹出卡片。 -->
<template>
  <template v-if="comments && controller">
    <!-- 换文档后评论接口是新的一份，整个重挂，不把上一份的状态带过去。 -->
    <Teleport
      v-if="comments.surface.value.column && comments.layer.value"
      :key="controller.documentId"
      :to="comments.layer.value"
    >
      <CommentColumn
        v-if="comments.threadsByBlock.value.size > 0 || comments.draft.value"
        :editor="editor"
        :layer="comments.layer.value"
        :comments="comments"
        :controller="controller"
      />
    </Teleport>
    <CommentPopover
      v-else-if="comments.popoverBlockId.value"
      :key="controller.documentId"
      :editor="editor"
      :comments="comments"
      :controller="controller"
    />
  </template>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue';
import type { Editor } from '@tiptap/vue-3';
import { EDITOR_COMMENTS_KEY } from '../definitions/editorComments';
import CommentColumn from './CommentColumn.vue';
import CommentPopover from './CommentPopover.vue';

defineProps<{ readonly editor: Editor }>();

const comments = inject(EDITOR_COMMENTS_KEY, null);
const controller = computed(() => comments?.controller.value ?? null);
</script>
