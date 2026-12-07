import { errorToString } from '@linnya/foundation';
import { useTimer } from '@linnya/renderer-ui';
import type {
  BaseColumnStatistics,
  BaseRowQuery,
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
  let dirtySinceLastFetch = true;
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
        dirtySinceLastFetch = true;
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

  function buildStatisticsQuery(): BaseRowQuery {
    return {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };
  }

  async function fetchStatisticsNow(): Promise<void> {
    const statsFn = options.source.value.statistics;
    if (!statsFn || !hasActiveStatistics.value) {
      loading.value = false;
      return;
    }
    const seq = ++requestSeq;
    loading.value = true;
    requestCount.value += 1;
    try {
      const result = await statsFn(buildStatisticsQuery());
      if (seq !== requestSeq) return;
      snapshot.value = result;
      dirtySinceLastFetch = false;
    } catch (error) {
      if (seq !== requestSeq) return;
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
    dirtySinceLastFetch = true;
    if (!hasStatisticsPort.value || !hasActiveStatistics.value) return;
    if (immediate) {
      refreshTimer.cancel();
      void fetchStatisticsNow();
      return;
    }
    refreshTimer.start(() => {
      void fetchStatisticsNow();
    }, STATS_DEBOUNCE_MS);
  }

  // 只在容器、筛选条件或数据源替换（全窗失效）时刷新统计，绝不响应滚动事件。
  const queryKey = computed(() =>
    JSON.stringify({
      containerId: options.containerId.value,
      filter: options.filter.value ?? null,
    })
  );

  watch(
    [queryKey, options.source],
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

    if (choice !== 'none' && (snapshot.value === null || dirtySinceLastFetch)) {
      scheduleRefresh(true);
    }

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
