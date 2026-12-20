import { inject, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { observeElementHeight } from '@/shared/composables/observeElementHeight';
import { CONVERSATION_COMPOSER_HEIGHT_PORT_KEY } from '../../definitions/conversationComposerHeight';

/**
 * 实测对话底部输入区（含审批卡与输入框）的高度并上报给装配方。
 * 没有装配方提供端口时不测量，也不报错。
 */
export function useConversationComposerHeightReporting(target: Ref<HTMLElement | null>): void {
  const port = inject(CONVERSATION_COMPOSER_HEIGHT_PORT_KEY, null);
  if (!port) return;
  const height = ref(0);
  const stopObserve = observeElementHeight(target, height);
  watch(height, value => port.reportHeight(value), { immediate: true });
  onBeforeUnmount(() => {
    stopObserve();
    port.reportHeight(0);
  });
}
