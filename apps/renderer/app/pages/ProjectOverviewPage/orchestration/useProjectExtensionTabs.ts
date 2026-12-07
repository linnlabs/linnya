import { computed, ref, watch, type Ref } from 'vue';
import { useLocalization } from '@app/localization';
import { useProjectOverviewPages } from '@/app/plugins/composables';

export function useProjectExtensionTabs(projectId: Ref<string>) {
  const pages = useProjectOverviewPages();
  const counts = ref<Record<string, number | null>>({});
  const { t } = useLocalization();
  watch([projectId, pages], ([project, entries], _, onCleanup) => {
    counts.value = {};
    for (const { id, page } of entries) {
      const count = page.count;
      if (!count) continue;
      let request: AbortController | undefined;
      const refresh = async () => {
        request?.abort();
        const current = new AbortController();
        request = current;
        try {
          const value = await count.read(project, current.signal);
          if (!current.signal.aborted) counts.value[id] = Number.isSafeInteger(value) && value >= 0 ? value : null;
        } catch {
          if (!current.signal.aborted) counts.value[id] = null;
        }
      };
      // 项目切换和停用时撤销订阅与旧请求，迟到的数字不能覆盖另一份项目。
      onCleanup(() => request?.abort());
      try {
        const off = count.subscribe?.(project, refresh);
        if (off) onCleanup(off);
      } catch { continue; }
      void refresh();
    }
  }, { immediate: true });
  const extensionTabs = computed(() => pages.value.map(({ id, page }) => ({ id, label: t(page.title), count: counts.value[id] ?? null })));
  return { extensionTabs, pages };
}
