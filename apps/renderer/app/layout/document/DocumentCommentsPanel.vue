<!-- 按文档挂载的右侧评论列表壳：连接当前文档的评论接口、统一动作处理、显示方式菜单与焦点回交。 -->
<template>
  <CommentList
    ref="listRef"
    v-model:active-thread-id="activeThreadId"
    :threads="controller.threads.value"
    :name-author="nameAuthor"
    :batch-resolving="resolvingAgentReplied"
    :agents="agents"
    :agent-runs="agentRuns"
    v-on="threadEvents"
    @reveal="handleReveal"
    @resolve-agent-replied="resolveAgentReplied"
    @hand-over="handOver"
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
  COMMENT_AGENT_DIRECTORY_KEY,
  COMMENT_AUTHOR_NAME_KEY,
  CommentList,
  readDocumentCommentAgentRuns,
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
const agents = inject(COMMENT_AGENT_DIRECTORY_KEY, undefined);
const agentRuns = computed(() => readDocumentCommentAgentRuns(props.controller).states);
const { threadEvents, resolveAgentReplied, resolvingAgentReplied, handOver } = useCommentThreadActions(
  () => props.controller,
  agents,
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

function handleClose(): void {
  commentsView.setListOpen(false);
  focusCommentHeaderButton();
}

onMounted(() => {
  if (consumeCommentListOpenedByKeyboard()) {
    void nextTick(() => listRef.value?.focusPanel());
  }
});
</script>
