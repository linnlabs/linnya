import { ref, shallowRef, watch, type Ref } from 'vue';
import { useDocumentVisibility } from '@vueuse/core';
import { useWorkbenchStore } from '../store/workbenchStore';

/**
 * 读一个时间窗口，显示期间跟着总览的失效信号重读。`query` 为空时不读。
 *
 * 每个窗口独立排队。换窗口或离开时既取消请求，也拒收已经进入解析阶段的旧响应；
 * 重读失败保留同一窗口已经读到的内容。
 */
export function useWindowRead<Query, Result>(
  query: Readonly<Ref<Query | null>>, read: (query: Query, signal: AbortSignal) => Promise<Result>,
) {
  const store = useWorkbenchStore();
  const visibility = useDocumentVisibility();
  const result = shallowRef<Result | null>(null);
  const failed = ref(false);
  const loading = ref(false);

  watch([query, visibility] as const, ([next, visible], [previous], onCleanup) => {
    if (next !== previous) {
      result.value = null;
      failed.value = false;
      loading.value = false;
    }
    if (next === null || visible !== 'visible') return;
    const current = next;
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    let again = false;
    async function load(): Promise<void> {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      loading.value = true;
      do {
        again = false;
        try {
          const value = await read(current, signal);
          if (signal.aborted) return;
          result.value = value;
          failed.value = false;
        } catch (error: unknown) {
          if (signal.aborted) return;
          console.warn('[workbench] 读取工作记录失败', error);
          failed.value = true;
        }
      } while (again);
      reading = false;
      loading.value = false;
    }
    const stop = watch(() => store.activityRevision, load);
    onCleanup(() => {
      stop();
      controller.abort();
    });
    void load();
  }, { immediate: true });

  return { result, failed, loading };
}
