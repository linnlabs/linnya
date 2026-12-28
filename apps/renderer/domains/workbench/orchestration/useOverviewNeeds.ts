import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { isModalOverlayOpen } from '@linnya/renderer-ui';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import { collectSortedNeeds, groupOverviewNeeds, nextAfterCompletion } from '../functions/overviewProjection';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';

export function useOverviewNeeds(
  summary: () => WorkbenchSummary,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
) {
  const view = useWorkbenchViewStore();
  const preferences = useOverviewDisplayStore();
  const display = computed(() => preferences.display.needs);
  const groups = computed(() => groupOverviewNeeds(
    collectSortedNeeds(summary(), presentation, message, display.value.sort), display.value.group,
  ));
  // 分组会改变相邻关系，面板计数、方向键和处理完的“下一件”都以最终显示顺序为准。
  const items = computed(() => groups.value.flatMap(group => group.items));
  const active = computed(() => {
    const panel = view.activePanel;
    if (panel?.kind !== 'need') return null;
    const index = items.value.findIndex(item => item.key === panel.key);
    return { index, item: items.value[index] ?? panel.snapshot };
  });
  // 打开、重新分组或汇总刷新都可能改变位置。原件移出时保留它最后一次可见的行号。
  let lastVisibleIndex = 0;
  watch(active, current => {
    if (current && current.index >= 0) lastVisibleIndex = current.index;
  }, { immediate: true });
  watch(items, () => {
    const current = active.value;
    if (current && current.index >= 0) view.syncNeedSnapshot(current.item);
  });

  function step(delta: -1 | 1): void {
    const current = active.value;
    if (!current || current.index < 0) return;
    const next = items.value[current.index + delta];
    if (next) view.openNeedPanel(next);
  }

  /** 从已处理的那件往下走。汇总可能还没移走它，也可能已经移走。 */
  function advance(): void {
    const current = active.value;
    const next = current && nextAfterCompletion(items.value, current.index, lastVisibleIndex);
    if (next) view.openNeedPanel(next);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!active.value || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input,textarea,select'))) return;
    if (isModalOverlayOpen()) return;
    event.preventDefault();
    step(event.key === 'ArrowUp' ? -1 : 1);
  }
  onMounted(() => window.addEventListener('keydown', handleKeyDown));
  onBeforeUnmount(() => window.removeEventListener('keydown', handleKeyDown));
  return { active, groups, items, display, step, advance };
}
