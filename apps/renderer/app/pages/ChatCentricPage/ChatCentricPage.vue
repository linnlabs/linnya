<template>
  <div ref="pageRef" class="chat-centric-page">
    <WorkspaceConversationSurface presentation="home" />
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import { observeElementHeight } from '@/app/layout/composables/observeElementHeight';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useConversationContentPhaseSelector } from '@/domains/conversation/store/conversationContentPhaseSelector';
import WorkspaceConversationSurface from '@/app/pages/WorkspaceConversationSurface/WorkspaceConversationSurface.vue';

const layoutStore = useLayoutStore();
const navigationScope = useNavigationScope();
const contentPhase = useConversationContentPhaseSelector();

const pageRef = ref<HTMLElement | null>(null);
const composerRegion = ref<HTMLElement | null>(null);
const composerHeight = ref(0);
const stopObserveComposer = observeElementHeight(composerRegion, composerHeight);

/**
 * 居中对话的输入区在空态是 centered-input-box，有消息时是 ConversationHost 的底部 footer；
 * 后者同时包含审批卡和输入框，整体避让才不会只盖住输入框上方那张卡。
 */
function resolveComposerRegion(): HTMLElement | null {
  const root = pageRef.value;
  if (!root) return null;
  const input = root.querySelector<HTMLElement>('.ai-assistant-input');
  if (!input) return null;
  return input.closest<HTMLElement>('.panel-footer')
    ?? input.closest<HTMLElement>('.centered-input-box')
    ?? input;
}

function syncComposerRegion(): void {
  composerRegion.value = resolveComposerRegion();
}

watch(
  [() => navigationScope.currentScope.kind, contentPhase],
  () => { void nextTick(syncComposerRegion); },
  { flush: 'post' },
);

onMounted(() => {
  void nextTick(syncComposerRegion);
});

watch(composerHeight, (height) => {
  layoutStore.setConversationComposerHeight(height);
}, { immediate: true });

onBeforeUnmount(() => {
  stopObserveComposer();
  layoutStore.setConversationComposerHeight(0);
});
</script>
