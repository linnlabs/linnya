<template>
  <div class="message-window-unavailable" role="status">
    <h3 class="message-window-unavailable__title">
      {{ conversationMessage('conversation.view.historyUnavailable.title') }}
    </h3>
    <p class="message-window-unavailable__description">
      {{ conversationMessage('conversation.view.historyUnavailable.description') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { useConversationLocalization } from '../../ui/useConversationLocalization';

const { conversationMessage } = useConversationLocalization();
</script>
