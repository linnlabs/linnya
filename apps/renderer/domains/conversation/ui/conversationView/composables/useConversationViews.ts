import { onBeforeMount, ref, shallowRef } from 'vue';

// 缓存组件定义，不缓存会话实例。再次打开时同步挂载，避免已经可读的历史闪回骨架。
const views = shallowRef<typeof import('../conversationViews')>();

export function useConversationViews() {
  const loadFailed = ref(false);
  onBeforeMount(async () => {
    if (views.value) return;
    try {
      views.value = await import('../conversationViews');
    } catch (error) {
      console.error('[ConversationHost] 加载消息视图失败', error);
      loadFailed.value = true;
    }
  });
  return { views, loadFailed };
}
