<template>
  <div
    class="conversation-chat-surface"
    :class="{ 'conversation-chat-surface--compact': variant === 'compact' }"
    :data-empty-composer-placement="emptyComposerPlacement"
  >
    <slot name="overlay" />

    <main ref="mainRef" class="conversation-chat-main">
      <MessageWindowError :conversation-id="assistantStore.activeConversationId ?? assistantStore.selectedConversationId" />
      <template v-if="!shouldMountHost">
        <ClientNoticeMessage
          v-for="notice in localNotices"
          :key="notice.id"
          :message="notice"
        />
      </template>

      <div
        v-if="!shouldMountHost && emptyComposerPlacement === 'footer'"
        class="conversation-chat-footer-empty-layout"
      >
        <div class="conversation-chat-footer-empty-content">
          <ConversationEmptyState />
        </div>

        <footer class="conversation-chat-footer-empty-footer">
          <AiAssistantInput
            :placeholder="inputPlaceholder"
            :variant="variant"
            :disabled="isHistoryReplayLoading"
          />
        </footer>
      </div>

      <div v-else-if="!shouldMountHost" class="empty-state-layout">
        <div class="empty-state-content" :style="emptyStateVisualOffsetStyle">
          <slot name="empty-mark">
            <div v-if="emptyMark" class="empty-mark">{{ emptyMark }}</div>
          </slot>

          <h1 class="empty-heading">{{ emptyHeading }}</h1>
          <p v-if="emptyDescription" class="empty-description">{{ emptyDescription }}</p>

          <div class="centered-input-box">
            <AiAssistantInput
              :placeholder="inputPlaceholder"
              :variant="variant"
              :disabled="isHistoryReplayLoading"
            />
          </div>

          <div v-if="$slots.emptyActions" class="empty-actions">
            <slot name="emptyActions" />
          </div>
        </div>
      </div>

      <ConversationHost
        v-else
        :message-entry-animation="messageEntryAnimation"
        :is-timeline-collapsed="isTimelineCollapsed"
        :is-active="isActive"
        :input-placeholder="inputPlaceholder"
        :input-variant="variant"
        use-own-scroll-viewport
        class="conversation-chat-host"
      />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useAssistantStore } from '../store/assistantStore';
import { useConversationContentPhaseSelector } from '../store/conversationContentPhaseSelector';
import {
  isConversationHistoryPendingPhase,
  shouldMountConversationHost,
} from '../functions/conversationContentPhase';
import type {
  ConversationEmptyComposerPlacement,
  ConversationSurfaceVariant,
} from '../definitions/conversationPresentation';
import AiAssistantInput from './AiAssistantInput.vue';
import ConversationHost from './ConversationHost.vue';
import { useMessageEntryAnimation } from './conversationView/composables/useMessageEntryAnimation';
import ConversationEmptyState from './components/ConversationEmptyState.vue';
import { useClientNoticePresentation } from '../features/client-notices';
import ClientNoticeMessage from '../features/client-notices/ui/ClientNoticeMessage.vue';
import MessageWindowError from '../message-window/ui/MessageWindowError.vue';

const props = withDefaults(defineProps<{
  emptyHeading: string;
  emptyDescription?: string;
  emptyMark?: string;
  inputPlaceholder?: string;
  variant?: ConversationSurfaceVariant;
  emptyComposerPlacement?: ConversationEmptyComposerPlacement;
  isActive?: boolean;
}>(), {
  variant: 'regular',
  emptyComposerPlacement: 'center',
  isActive: true,
});

const assistantStore = useAssistantStore();
const mainRef = ref<HTMLElement | null>(null);
const mainHeight = ref(0);

const contentPhase = useConversationContentPhaseSelector();
// 空态没有 Host，等到消息视图挂载才开始观察会漏掉刚发出的第一条消息。
const messageEntryAnimation = useMessageEntryAnimation({
  isActive: () => props.isActive,
  contentPhase,
  conversation: () => assistantStore.activeConversation,
});
const isHistoryReplayLoading = computed(() => isConversationHistoryPendingPhase(contentPhase.value));
const shouldMountHost = computed(() => shouldMountConversationHost(contentPhase.value));
const isTimelineCollapsed = computed(() => assistantStore.isTimelineCollapsed);
// 空态不挂载 Host；仅此时由 surface 呈现同一 outbox，避免丢错或重复显示。
const { localNotices } = useClientNoticePresentation({
  conversationId: () => assistantStore.activeConversationId,
  messages: () => assistantStore.activeMessages,
  isActive: () => props.isActive && !shouldMountHost.value,
});

const emptyStateVisualOffsetStyle = computed(() => {
  const aestheticLift = Math.min(28, Math.max(8, Math.round(mainHeight.value * 0.035)));
  const offset = Math.round(aestheticLift + 10);
  return {
    transform: `translateY(-${offset}px)`,
  };
});

const updateMainHeight = () => {
  mainHeight.value = mainRef.value?.offsetHeight ?? 0;
};

let mainResizeObserver: ResizeObserver | null = null;

onMounted(async () => {
  await nextTick();
  updateMainHeight();
  mainResizeObserver = new ResizeObserver(updateMainHeight);
  if (mainRef.value) {
    mainResizeObserver.observe(mainRef.value);
  }
});

onBeforeUnmount(() => {
  if (mainResizeObserver) {
    mainResizeObserver.disconnect();
    mainResizeObserver = null;
  }
});
</script>
