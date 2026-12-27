import { computed } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { readWorkbenchHandled } from '../adapters/workbenchClient';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { handledDays } from '../functions/handledProjection';
import { useOlderPages } from './useOlderPages';

/** 已处理的列表是打开那一刻的记录，看的过程中不插入新行，重新打开才重读。 */
export function useHandledNeeds(summary: () => WorkbenchSummary, t: WorkbenchMessageResolver) {
  const { pages, failed, loading, load } = useOlderPages(readWorkbenchHandled);
  const last = computed(() => pages.value[pages.value.length - 1]);
  const more = computed(() => !!last.value && last.value.next_before !== null);
  function loadNext(): void {
    void load(last.value?.next_before ?? null);
  }

  loadNext();

  const days = computed(() => handledDays(pages.value.flatMap(page => page.items), summary(), t));
  const problem = computed(() => {
    if (failed.value) return t('workbench.handled.failed');
    const sources = [...new Set(pages.value.flatMap(page => page.unavailable))];
    return sources.length ? t('workbench.partial', {
      sources: sources.map(source => t(`workbench.source.${source}`)).join(t('workbench.listSeparator')),
    }) : null;
  });
  return { pages, days, more, loading, failed, loadNext, problem };
}
