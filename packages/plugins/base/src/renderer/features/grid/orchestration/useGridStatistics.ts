import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import { errorToString } from '@linnya/foundation';
import { useTimer } from '@linnya/renderer-ui';
import type {
  BaseColumnStatistics,
  BaseRowWindowSource,
  BaseSort,
  BaseStatistic,
  BaseView,
  BaseViewLayoutTarget,
} from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  normalizeActiveStatisticsMap,
  type GridStatisticChoice,
} from '../functions/gridStatistics';

export interface GridStatisticsSnapshot {
  readonly count: number;
  readonly columns: Readonly<Record<string, BaseColumnStatistics>>;
}

export interface UseGridStatisticsOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly windowRevision?: Ref<number | undefined>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly savedStatistics: Ref<BaseView['statistics'] | undefined>;
  readonly getLayoutTarget: () => BaseViewLayoutTarget;
  readonly updateLayoutRevision: (revision: number) => void;
  readonly translate?: Ref<GridTranslateFn>;
}

const STATS_DEBOUNCE_MS = 120;

export function useGridStatistics(options: UseGridStatisticsOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const selectedMap = shallowRef<Readonly<Record<string, BaseStatistic>>>({});
  const snapshot = shallowRef<GridStatisticsSnapshot | null>(null);
  const loading = shallowRef(false);
  const notice = shallowRef<string | null>(null);
  const requestCount = shallowRef(0);

  let requestSeq = 0;
  let unsubRow: (() => void) | null = null;
  let lastContainerId = options.containerId.value;
  let lastViewId = options.getLayoutTarget().viewId;

  const refreshTimer = useTimer();

  const hasStatisticsPort = computed(() => typeof options.source.value.statistics === 'function');
  const canPersistStatistics = computed(
    () => typeof options.source.value.operations?.saveViewStatistics === 'function'
  );

  // 将宿主视图上保存的 statistics 同步到本地选择；若父层未传（undefined），保留当前会话内的用户选择。
  watch(
    [options.savedStatistics, options.resolvedColumns, options.containerId, () => options.getLayoutTarget().viewId],
    ([saved, cols, containerId, viewId]) => {
      const switchedTarget = containerId !== lastContainerId || viewId !== lastViewId;
      if (switchedTarget) {
        lastContainerId = containerId;
        lastViewId = viewId;
        snapshot.value = null;
        selectedMap.value = normalizeActiveStatisticsMap(saved, cols);
        return;
      }
      if (saved !== undefined) {
        selectedMap.value = normalizeActiveStatisticsMap(saved, cols);
      } else {
        selectedMap.value = normalizeActiveStatisticsMap(selectedMap.value, cols);
      }
    },
    { immediate: true }
  );

  const hasActiveStatistics = computed(() => Object.keys(selectedMap.value).length > 0);

  const rowQuery = computed(() => buildViewRowQuery({ containerId: options.containerId.value, filter: options.filter.value, sorts: options.sorts.value }));

  async function fetchStatisticsNow(
    seq: number,
    statsFn: NonNullable<BaseRowWindowSource['statistics']>
  ): Promise<void> {
    requestCount.value += 1;
    try {
      const result = await statsFn(rowQuery.value, Object.keys(selectedMap.value));
      if (seq !== requestSeq) return;
      snapshot.value = result;
      notice.value = null;
    } catch (error) {
      if (seq !== requestSeq) return;
      snapshot.value = null;
      notice.value = formatGridMessage(getTranslate(), 'base.grid.statistics.loadFailed', {
        reason: errorToString(error),
      });
    } finally {
      if (seq === requestSeq) {
        loading.value = false;
      }
    }
  }

  function scheduleRefresh(immediate = false): void {
    // 失效时就淘汰在途结果，不能让它在逐行写入的防抖期间覆盖页脚。
    const seq = ++requestSeq;
    const statsFn = options.source.value.statistics;
    if (!statsFn || !hasActiveStatistics.value) {
      refreshTimer.cancel();
      snapshot.value = null;
      loading.value = false;
      return;
    }
    loading.value = true;
    const refresh = () => void fetchStatisticsNow(seq, statsFn);
    if (immediate) {
      refreshTimer.cancel();
      refresh();
    } else {
      refreshTimer.start(refresh, STATS_DEBOUNCE_MS);
    }
  }

  const queryKey = computed(() =>
    JSON.stringify({
      containerId: options.containerId.value,
      filter: options.filter.value ?? null,
      columns: Object.keys(selectedMap.value).sort(),
    })
  );

  // 整窗失效已合并整批写入，和查询切换一样立即重算。滚动取块不改变窗口修订号。
  watch(
    [queryKey, options.source, () => options.windowRevision?.value],
    () => {
      scheduleRefresh(true);
    },
    { immediate: true }
  );

  // 订阅表内行级变更事件（外部写入、后端推送等），防抖刷新统计。
  watch(
    [options.source, options.containerId],
    ([source, containerId]) => {
      unsubRow?.();
      unsubRow = source.subscribe(containerId, () => {
        scheduleRefresh(false);
      });
    },
    { immediate: true }
  );

  onScopeDispose(() => {
    refreshTimer.cancel();
    unsubRow?.();
    unsubRow = null;
  });

  function notifyDataChanged(): void {
    scheduleRefresh(false);
  }

  function getSelectedStatistic(columnId: string): BaseStatistic | null {
    return selectedMap.value[columnId] ?? null;
  }

  async function selectStatistic(
    columnId: string,
    choice: GridStatisticChoice
  ): Promise<boolean> {
    const previous = selectedMap.value;
    const next: Record<string, BaseStatistic> = { ...previous };
    if (choice === 'none') {
      delete next[columnId];
    } else {
      next[columnId] = choice;
    }
    selectedMap.value = next;
    notice.value = null;

    const saveFn = options.source.value.operations?.saveViewStatistics;
    if (!saveFn) {
      return true;
    }

    const target = options.getLayoutTarget();
    try {
      const receipt = await saveFn({
        containerId: options.containerId.value,
        viewId: target.viewId,
        expectedLayoutRevision: target.expectedLayoutRevision,
        statistics: next,
      });
      if (!receipt.ok) {
        selectedMap.value = previous;
        notice.value =
          receipt.message ||
          formatGridMessage(getTranslate(), 'base.grid.statistics.saveFailed');
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      return true;
    } catch (error) {
      selectedMap.value = previous;
      notice.value = formatGridMessage(getTranslate(), 'base.grid.statistics.saveFailedReason', {
        reason: errorToString(error),
      });
      return false;
    }
  }

  function clearNotice(): void {
    notice.value = null;
  }

  return {
    selectedMap,
    snapshot,
    loading,
    notice,
    requestCount,
    hasStatisticsPort,
    canPersistStatistics,
    hasActiveStatistics,
    getSelectedStatistic,
    selectStatistic,
    notifyDataChanged,
    clearNotice,
  };
}
