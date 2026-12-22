<!-- 处理状态的小记号，与侧栏对话行的一致：进行中是 Linnya 摇曳，等用户处理是强调色圆点，没有得到回复是错误色圆点。 -->
<template>
  <span v-if="tone" class="comment-agent-mark" :class="`comment-agent-mark--${tone}`">
    <LinnyaLoadingIcon v-if="tone === 'running'" class="comment-agent-mark__loading" activity="thinking" />
    <span v-else class="comment-agent-mark__dot" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { LinnyaLoadingIcon } from '@linnya/renderer-ui/icons';
import type { CommentAgentRunState } from '../definitions/commentAgents';
import { resolveCommentAgentRunTone } from '../functions/commentAgentRuns';

const props = defineProps<{ readonly run: CommentAgentRunState | undefined }>();
const tone = computed(() => props.run && resolveCommentAgentRunTone(props.run));
</script>
