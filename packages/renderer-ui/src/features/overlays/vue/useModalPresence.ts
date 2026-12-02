import { computed, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { ModalPresence } from '../definitions/modalPresence';

/**
 * 让“用 v-if 按某个值挂载”的弹窗也能播放进出场动画。
 *
 * 为什么需要：Modal 的离场动画要靠 `isVisible` 变为 false 才会播放；调用方如果在关闭时直接卸载组件，
 * Teleport 里的内容会被立即移除，动画没有机会播放。这里把最后一次的值留到 `after-leave` 再放下，
 * 调用方写 `v-if="retained"`、`:is-visible="visible"`、`@after-leave="onAfterLeave"` 即可。
 * 离场途中又打开（值重新变为非空）时，保留的值换成新值，弹窗不会被卸载。
 */
export function useModalPresence<T>(source: MaybeRefOrGetter<T | null | undefined>): ModalPresence<T> {
  const retained = shallowRef<T | null>(toValue(source) ?? null);
  const visible = computed(() => toValue(source) != null);

  watch(() => toValue(source), (value) => {
    if (value != null) retained.value = value;
  }, { flush: 'sync' });

  function onAfterLeave(): void {
    if (toValue(source) == null) retained.value = null;
  }

  return { retained: computed(() => retained.value), visible, onAfterLeave };
}
