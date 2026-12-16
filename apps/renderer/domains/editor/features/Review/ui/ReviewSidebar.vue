<template>
  <div class="review-sidebar">
    <Transition
      name="review-sidebar-fade"
      mode="out-in"
    >
      <ReviewSetup v-if="reviewStore.status === 'idle'" />
      <ReviewAgentCreator v-else-if="reviewStore.status === 'creating_agent'" />
      <ReviewProcessing v-else-if="reviewStore.status === 'processing'" />
      <ReviewDashboard v-else />
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, computed, watch, ref } from 'vue';
import { useReviewStore } from '../store/reviewStore';
import { useReviewActions } from '../runtime';
import { useUIStore } from '@shared/stores/ui';
import { useFileStore } from '@/app/active-document';
import { hasReviewAnnotations } from '../functions/reviewRunPolicy';
import ReviewSetup from './views/ReviewSetup.vue';
import ReviewAgentCreator from './views/ReviewAgentCreator.vue';
import ReviewProcessing from './views/ReviewProcessing.vue';
import ReviewDashboard from './views/ReviewDashboard.vue';

const reviewStore = useReviewStore();
const reviewActions = useReviewActions();
const uiStore = useUIStore();
const fileStore = useFileStore();

// 标记是否已检查初始状态（避免用户点击“新审阅”后自动跳回结果页）
const hasCheckedInitialState = ref(false);

const editorInstance = computed(() => uiStore.getEditor());
const annotationStore = computed(() => editorInstance.value?.annotationStore);

function syncInitialReviewStatus(annotations: unknown): void {
  if (hasCheckedInitialState.value) return;
  if (reviewStore.status !== 'idle') return;
  if (hasReviewAnnotations(annotations)) {
    reviewStore.setStatus('results');
    hasCheckedInitialState.value = true;
  }
}

// 切换文档时中止旧审阅并重置当前文档的审阅状态；若新文档已有审阅批注则直接进入结果页。
watch(
  () => fileStore.currentFilePath,
  (nextDocumentId) => {
    hasCheckedInitialState.value = false;
    reviewActions.handleDocumentSwitch(nextDocumentId);
    syncInitialReviewStatus(annotationStore.value?.annotations?.value);
  }
);

// 监听批注加载，如果有 Review 历史则自动跳转到结果页
watch(
  () => annotationStore.value?.annotations?.value,
  (annotations) => {
    syncInitialReviewStatus(annotations);
  },
  { immediate: true, deep: true }
);

onMounted(() => {
  // 面板在关闭状态下切换过文档，或上次切换时由外壳先卸载面板：重新挂载先对齐当前文档上下文。
  reviewActions.handleDocumentSwitch(fileStore.currentFilePath);
  syncInitialReviewStatus(annotationStore.value?.annotations?.value);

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
