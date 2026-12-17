import { nextTick, watch, type Ref } from 'vue';

/**
 * 放下卡片后让卡位滑到新位置：先记下每张卡此刻画在哪，换上新数据后从那里滑过去。
 * 不用 CSS transition：带排序的视图里被移动的正是刚放下的那张卡，Vue 换位时会重新插入它的节点，过渡会丢。
 */
export function useBoardSlotGlide(options: {
  readonly trackRef: Ref<HTMLElement | null>;
  readonly cards: Ref<unknown>;
  readonly enabled: () => boolean;
}): void {
  const running = new Map<string, Animation>();

  function readSlots(): Map<string, { readonly el: HTMLElement; readonly top: number }> {
    const slots = new Map<string, { readonly el: HTMLElement; readonly top: number }>();
    for (const el of options.trackRef.value?.querySelectorAll<HTMLElement>('[data-board-slot-row-id]') ?? []) {
      slots.set(el.dataset.boardSlotRowId ?? '', { el, top: el.getBoundingClientRect().top });
    }
    return slots;
  }

  watch(
    options.cards,
    async () => {
      if (!options.enabled()) return;
      // 连续两次换位时从画面上的当前位置接着滑，不跳回上一次的起点。
      const before = readSlots();
      await nextTick();
      for (const animation of running.values()) animation.cancel();
      running.clear();
      for (const [rowId, { el, top }] of readSlots()) {
        const offset = (before.get(rowId)?.top ?? top) - top;
        if (offset === 0) continue;
        const style = getComputedStyle(el);
        const animation = el.animate(
          [{ translate: `0 ${offset}px` }, { translate: '0 0' }],
          {
            duration: Number.parseFloat(style.getPropertyValue('--duration-medium')),
            easing: style.getPropertyValue('--ease-standard'),
          }
        );
        running.set(rowId, animation);
      }
    },
    { flush: 'pre' }
  );
}
