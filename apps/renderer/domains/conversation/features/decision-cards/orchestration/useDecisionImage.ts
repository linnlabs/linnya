import { onBeforeUnmount, shallowRef, watch } from 'vue';
import type { DecisionImageRef, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import type { DecisionCardPort } from '../definitions/decisionCardPort';

export type DecisionImageView =
  | { readonly status: 'loading' | 'failed' | 'changed' | 'missing' }
  | { readonly status: 'ready'; readonly url: string };

/**
 * 按摘要取提卡时的那张图。材料状态是整项的（对比图里可能只有一张变了），所以照样逐张读取，
 * 读不到那一版才显示占位，另一张仍能看。
 */
export function useDecisionImage(input: {
  readonly cardId: () => string;
  readonly image: () => DecisionImageRef;
  readonly state: () => DecisionMaterialState;
  readonly port: () => DecisionCardPort;
}) {
  const view = shallowRef<DecisionImageView>({ status: 'loading' });
  let controller: AbortController | null = null;

  function release(): void {
    controller?.abort();
    controller = null;
    if (view.value.status === 'ready') URL.revokeObjectURL(view.value.url);
  }

  async function load(): Promise<void> {
    release();
    view.value = { status: 'loading' };
    const current = new AbortController();
    controller = current;
    try {
      const blob = await input.port().loadImage(input.cardId(), input.image().sha256, current.signal);
      if (current.signal.aborted) return;
      view.value = blob
        ? { status: 'ready', url: URL.createObjectURL(blob) }
        : { status: input.state() === 'missing' ? 'missing' : 'changed' };
    } catch (error: unknown) {
      if (current.signal.aborted) return;
      console.warn('[DecisionCards] 读取材料图片失败', { cardId: input.cardId(), error });
      view.value = { status: 'failed' };
    }
  }

  // 分开列出来源：卡片列表每次重读都会换新对象，内容没变时不重新取图，否则会闪一下并关掉大图。
  watch([input.cardId, () => input.image().sha256, input.state], () => void load(), { immediate: true });
  onBeforeUnmount(release);
  return { view, reload: load };
}
