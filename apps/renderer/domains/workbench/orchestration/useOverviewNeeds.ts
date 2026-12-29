import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { isModalOverlayOpen } from '@linnya/renderer-ui';
import type {
  OverviewIncomingEntry,
  OverviewIncomingFeed,
  OverviewNeedItem,
  OverviewQueueItem,
} from '../definitions/overviewProjection';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import {
  collectSortedQueueItems,
  groupOverviewQueueItems,
  nextAfterCompletion,
} from '../functions/overviewProjection';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';

export type ActiveOverviewQueueSelection =
  | { readonly kind: 'need'; readonly key: string; readonly index: number; readonly item: OverviewNeedItem }
  | {
      readonly kind: 'incoming';
      readonly key: string;
      readonly index: number;
      readonly projectId: string;
      readonly itemId: string;
      readonly snapshot: OverviewIncomingEntry | null;
      readonly temporaryJump: boolean;
    };

export function useOverviewNeeds(
  summary: () => WorkbenchSummary,
  incomingFeed: () => OverviewIncomingFeed | undefined,
  presentation: WorkbenchPresentation,
  message: WorkbenchMessageResolver,
) {
  const view = useWorkbenchViewStore();
  const preferences = useOverviewDisplayStore();
  const display = computed(() => preferences.display.needs);

  const hasMoreIncoming = computed(() => Boolean(
    incomingFeed()?.available
    && incomingFeed()?.hasMore
    && (view.needsType === 'all' || view.needsType === 'incoming'),
  ));

  const sortedItems = computed(() => collectSortedQueueItems({
    summary: summary(),
    incomingEntries: incomingFeed()?.items ?? [],
    presentation,
    message,
    sort: display.value.sort,
    handledOnly: view.needsType === 'incoming' && view.incomingStatus === 'handled',
    projectId: view.needsProjectId,
    type: view.needsType,
  }));

  // 阅读中只固定行顺序，内容与权限仍取最新快照。失效的行立即消失，不能继续操作旧状态。
  const atTop = ref(true);
  const pinnedOrder = shallowRef<readonly string[] | null>(null);
  const scope = computed(() => JSON.stringify([
    view.needsProjectId, view.needsType, view.incomingStatus, display.value.sort, display.value.group,
  ]));
  function showUpdates() { pinnedOrder.value = null; }
  function setAtTop(top: boolean) {
    atTop.value = top;
    if (top) showUpdates();
  }
  watch(scope, showUpdates);
  watch(() => view.activePanel, panel => {
    if (!panel && atTop.value) showUpdates();
  });
  watch([sortedItems, () => incomingFeed()?.loadingMore], ([rows, loading], [previous, wasLoading]) => {
    // 主动翻页的结果直接追加。完成信号与行数据会在同一次 Vue 更新里到达。
    if (loading || wasLoading || (atTop.value && !view.activePanel) || !rows.length) return showUpdates();
    if (!previous.length || pinnedOrder.value) return;
    const prior = new Set(previous.map(row => row.key));
    if (rows.some(row => !prior.has(row.key))) pinnedOrder.value = [...prior];
  });
  const visibleRows = computed(() => {
    if (!pinnedOrder.value) return sortedItems.value;
    const latest = new Map(sortedItems.value.map(row => [row.key, row]));
    return pinnedOrder.value.flatMap(key => latest.get(key) ?? []);
  });
  const updateCount = computed(() => sortedItems.value.length - visibleRows.value.length);

  const groups = computed(() => groupOverviewQueueItems(visibleRows.value, display.value.group, {
    hasMoreIncoming: hasMoreIncoming.value,
    projectFilter: view.needsProjectId,
  }));

  // 分组会改变相邻关系，面板计数、方向键和处理完的“下一件”都以最终显示顺序为准。
  const items = computed<readonly OverviewQueueItem[]>(() => groups.value.flatMap(group => group.items));

  const active = computed<ActiveOverviewQueueSelection | null>(() => {
    const panel = view.activePanel;
    if (!panel || panel.kind === 'project') return null;
    if (panel.kind === 'need') {
      const index = items.value.findIndex(item => item.key === panel.key);
      const matched = index >= 0 ? items.value[index] : undefined;
      return {
        kind: 'need',
        key: panel.key,
        index,
        item: matched?.source === 'need' ? matched.needItem : panel.snapshot,
      };
    }
    const index = items.value.findIndex(item => item.key === panel.key);
    const matched = index >= 0 ? items.value[index] : undefined;
    return {
      kind: 'incoming',
      key: panel.key,
      index,
      projectId: panel.projectId,
      itemId: panel.itemId,
      snapshot: matched?.source === 'incoming' ? matched.entry : panel.snapshot,
      temporaryJump: panel.temporaryJump,
    };
  });

  // 打开、重新分组或汇总刷新都可能改变位置。原件移出时保留它最后一次可见的行号。
  let lastVisibleIndex = 0;
  watch(active, current => {
    if (current && current.index >= 0) lastVisibleIndex = current.index;
  }, { immediate: true });

  watch(items, () => {
    const current = active.value;
    if (!current || current.index < 0) return;
    const matched = items.value[current.index];
    if (matched?.source === 'need') view.syncNeedSnapshot(matched.needItem);
    else if (matched?.source === 'incoming') view.syncIncomingSnapshot(matched.entry);
  });

  function openQueueItem(target: OverviewQueueItem): void {
    if (target.source === 'need') {
      view.openNeedPanel(target.needItem);
      return;
    }
    view.openIncomingPanel({
      projectId: target.projectId,
      itemId: target.itemId,
      snapshot: target.entry,
      temporaryJump: false,
    });
  }

  function step(delta: -1 | 1): void {
    const current = active.value;
    if (!current || current.index < 0) return;
    const next = items.value[current.index + delta];
    if (next) openQueueItem(next);
  }

  /** 从已处理的那件往下走。汇总或来件列表可能还没移走它，也可能已经移走；空列表时关闭面板。 */
  function advance(): void {
    const current = active.value;
    const next = current && nextAfterCompletion(items.value, current.index, lastVisibleIndex);
    if (next) {
      openQueueItem(next);
      return;
    }
    view.closePanel();
  }

  function isInteractiveControlTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return target.isContentEditable
      || target.matches('input,textarea,select')
      || target.closest('[role="tablist"], [role="listbox"], [role="menu"]') !== null;
  }

  function moveListFocus(delta: -1 | 1): boolean {
    const activeElement = document.activeElement;
    if (!(activeElement instanceof HTMLElement)) return false;
    const listRoot = activeElement.closest('[data-testid="workbench-list"]');
    if (!listRoot) return false;
    const focusables = [...listRoot.querySelectorAll<HTMLElement>('[data-overview-id], [data-overview-load-more]')]
      .filter(el => !el.hasAttribute('disabled'));
    const currentIndex = focusables.indexOf(activeElement);
    if (currentIndex < 0) return false;
    const target = focusables[currentIndex + delta];
    if (!target) return false;
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (isInteractiveControlTarget(event.target)) return;
    if (isModalOverlayOpen()) return;

    const delta: -1 | 1 = event.key === 'ArrowUp' ? -1 : 1;
    // 面板打开时方向键跨组切换当前详情；焦点停在未打开面板的列表行/加载按钮上时按可见顺序移动焦点。
    if (active.value) {
      event.preventDefault();
      step(delta);
      return;
    }
    if (moveListFocus(delta)) {
      event.preventDefault();
    }
  }

  onMounted(() => window.addEventListener('keydown', handleKeyDown));
  onBeforeUnmount(() => window.removeEventListener('keydown', handleKeyDown));

  return { active, groups, items, display, updateCount, showUpdates, setAtTop, hasMoreIncoming, openQueueItem, step, advance };
}
