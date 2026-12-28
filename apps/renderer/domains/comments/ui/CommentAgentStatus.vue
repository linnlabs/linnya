<!-- 打开的卡片里，最后一条下面的处理状态：进行到哪一步，以及这一步能做什么。 -->
<template>
  <div class="comment-agent-status">
    <p class="comment-agent-status__text" role="status">
      <CommentAgentMark :run="run" aria-hidden="true" />
      <span>{{ formatCommentAgentRun(run, agents, message) }}</span>
    </p>
    <div v-if="canStop || canRetry || conversationId" class="comment-agent-status__links">
      <button v-if="canStop" type="button" class="comment-thread__link" @click.stop="emit('stop')">
        {{ message('comments.agent.action.stop') }}
      </button>
      <button v-if="canRetry" type="button" class="comment-thread__link" @click.stop="emit('retry')">
        {{ message('comments.agent.action.retry') }}
      </button>
      <button
        v-if="conversationId"
        type="button"
        class="comment-thread__link"
        @click.stop="emit('open-conversation', conversationId)"
      >
        {{ message('comments.action.openConversation') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CommentAgentDirectory, CommentAgentRunState } from '../definitions/commentAgents';
import { formatCommentAgentRun, resolveCommentAgentRunTone } from '../functions/commentAgentRuns';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentAgentMark from './CommentAgentMark.vue';

const props = defineProps<{
  readonly run: CommentAgentRunState;
  readonly agents: CommentAgentDirectory;
}>();

const emit = defineEmits<{
  stop: [];
  retry: [];
  'open-conversation': [conversationId: string];
}>();

const { message } = useCommentsMessages();
// 等用户处理时要到对话里批准或回答，这里不给停止。
const canStop = computed(() => props.run.status === 'running');
const canRetry = computed(() => resolveCommentAgentRunTone(props.run) === 'unfinished');
const conversationId = computed(() => ('conversationId' in props.run ? props.run.conversationId : null));
</script>
