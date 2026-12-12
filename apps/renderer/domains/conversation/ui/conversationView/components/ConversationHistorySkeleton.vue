<template>
  <Skeleton
    class="history-loading-state"
    :label="conversationMessage('conversation.view.historyLoading')"
  >
    <template v-for="turn in HISTORY_SKELETON_TURNS" :key="turn.user">
      <div class="history-loading-skeleton__user">
        <SkeletonBlock :width="turn.user" height="40px" radius="lg" />
      </div>
      <div class="history-loading-skeleton__assistant">
        <SkeletonBlock v-for="(width, index) in turn.assistant" :key="index" :width="width" />
      </div>
    </template>
  </Skeleton>
</template>

<script setup lang="ts">
import { Skeleton, SkeletonBlock } from '@linnya/renderer-ui';
import { useConversationLocalization } from '../../useConversationLocalization';

const { conversationMessage } = useConversationLocalization();
/* 历史回放骨架的固定形状：用户气泡宽度与助手回复的行宽，保持每次一致。 */
const HISTORY_SKELETON_TURNS = [
  { user: '46%', assistant: ['94%', '88%', '91%', '58%'] },
  { user: '32%', assistant: ['90%', '84%', '64%'] },
] as const;
</script>
