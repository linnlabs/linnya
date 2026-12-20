import { onScopeDispose, ref, shallowRef } from 'vue';

/**
 * 从新到旧一页接一页往前读。读失败就停下，已有的页不动，等用户重试；
 * 重新开始时丢弃还没回来的那一页。
 */
export function useOlderPages<Page>(read: (before: number | null, signal: AbortSignal) => Promise<Page>) {
  const pages = shallowRef<readonly Page[]>([]);
  const failed = ref(false);
  const loading = ref(false);
  let controller = new AbortController();

  async function load(before: number | null): Promise<void> {
    if (loading.value) return;
    const { signal } = controller;
    loading.value = true;
    try {
      const page = await read(before, signal);
      if (signal.aborted) return;
      pages.value = [...pages.value, page];
      failed.value = false;
    } catch (error: unknown) {
      if (signal.aborted) return;
      console.warn('[workbench] 读取更早的记录失败', error);
      failed.value = true;
    }
    loading.value = false;
  }

  function reset(): void {
    controller.abort();
    controller = new AbortController();
    pages.value = [];
    failed.value = false;
    loading.value = false;
  }

  onScopeDispose(() => controller.abort());
  return { pages, failed, loading, load, reset };
}
