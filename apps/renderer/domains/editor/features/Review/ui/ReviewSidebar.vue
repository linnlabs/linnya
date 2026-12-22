<template>
  <div class="review-sidebar">
    <Transition
      name="review-sidebar-fade"
      mode="out-in"
    >
      <ReviewSetup v-if="reviewStore.status === 'idle'" @start="handleStartReview" />
      <ReviewAgentCreator v-else-if="reviewStore.status === 'creating_agent'" />
      <ReviewProcessing v-else />
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, watch } from 'vue';
import { useReviewStore } from '../store/reviewStore';
import { useReviewActions } from '../runtime';
import { useFileStore } from '@/app/active-document';
import ReviewSetup from './views/ReviewSetup.vue';
import ReviewAgentCreator from './views/ReviewAgentCreator.vue';
import ReviewProcessing from './views/ReviewProcessing.vue';

const emit = defineEmits<{
  close: [];
}>();

const reviewStore = useReviewStore();
const reviewActions = useReviewActions();
const fileStore = useFileStore();

// 切换文档时中止旧审阅并重置当前文档的审阅状态。
watch(
  () => fileStore.currentFilePath,
  (nextDocumentId) => {
    reviewActions.handleDocumentSwitch(nextDocumentId);
  },
  { immediate: true },
);

function handleStartReview(): void {
  void reviewActions.startReview({
    onClosePanel: () => emit('close'),
  });
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    reviewActions.loadCustomAgents().catch((e: unknown) => {
      console.warn('[ReviewSidebar] 初始化加载自定义角色失败:', e);
    });
  }
});

onBeforeUnmount(() => {
  reviewActions.cancelReview('panel-close');
});
</script>
