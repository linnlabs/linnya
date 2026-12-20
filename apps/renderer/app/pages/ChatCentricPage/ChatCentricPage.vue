<template>
  <WorkspaceConversationSurface
    class="chat-centric-page"
    presentation="home"
  />
</template>

<script setup lang="ts">
import { provide } from 'vue';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { CONVERSATION_COMPOSER_HEIGHT_PORT_KEY } from '@/domains/conversation/definitions/conversationComposerHeight';
import WorkspaceConversationSurface from '@/app/pages/WorkspaceConversationSurface/WorkspaceConversationSurface.vue';

const layoutStore = useLayoutStore();
provide(CONVERSATION_COMPOSER_HEIGHT_PORT_KEY, Object.freeze({
  reportHeight: (height: number) => {
    layoutStore.setConversationComposerHeight(height);
  },
}));
</script>
