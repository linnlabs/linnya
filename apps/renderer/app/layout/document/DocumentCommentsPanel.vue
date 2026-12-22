<!-- 按文档挂载的右侧评论列表壳：连接当前文档的评论接口、统一动作处理、显示方式菜单与焦点回交。 -->
<template>
  <CommentList
    ref="listRef"
    v-model:active-thread-id="activeThreadId"
    :threads="controller.threads.value"
    :name-author="nameAuthor"
    :batch-resolving="resolvingAgentReplied"
    v-on="threadEvents"
    @reveal="handleReveal"
    @resolve-agent-replied="resolveAgentReplied"
    @close="handleClose"
  >
    <template #header-actions>
      <CommentDisplayMenu />
    </template>
  </CommentList>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onMounted, ref } from 'vue';
import {
  COMMENT_AUTHOR_NAME_KEY,
  CommentList,
  useCommentsViewStore,
  useCommentThreadActions,
  type DocumentCommentsController,
} from '@/domains/comments';
import {
  consumeCommentListOpenedByKeyboard,
  focusCommentHeaderButton,
} from '../orchestration/commentListFocusBridge';
import CommentDisplayMenu from './CommentDisplayMenu.vue';

const props = defineProps<{
  readonly controller: DocumentCommentsController;
}>();

const commentsView = useCommentsViewStore();
const nameAuthor = inject(COMMENT_AUTHOR_NAME_KEY, undefined);
const { threadEvents, resolveAgentReplied, resolvingAgentReplied } = useCommentThreadActions(
  () => props.controller,
);

const listRef = ref<InstanceType<typeof CommentList> | null>(null);

const activeThreadId = computed<string | null>({
  get: () => props.controller.activeThreadId.value,
  set: value => {
    const activeRef = props.controller.activeThreadId;
    activeRef.value = value;
  },
});

function handleReveal(threadId: string): void {
  void props.controller.reveal(threadId);
}

function handleClose(source?: 'button' | 'escape'): void {
  commentsView.setListOpen(false);
  if (source === 'escape') {
    focusCommentHeaderButton();
  }
}

onMounted(() => {
  if (consumeCommentListOpenedByKeyboard()) {
    void nextTick(() => listRef.value?.focusPanel());
  }
});
</script>
