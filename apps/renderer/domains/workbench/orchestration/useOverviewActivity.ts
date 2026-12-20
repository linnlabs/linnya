import { computed, ref, shallowRef, watch } from 'vue';
import { useDocumentVisibility } from '@vueuse/core';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchActivity, WorkbenchSummary } from '@app/schemas/workbench';
import { readWorkbenchActivity } from '../adapters/workbenchClient';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import { activityDays, activitySummary, visibleActivityRows } from '../functions/activityProjection';
import { ACTIVITY_WEEK, MAX_ACTIVITY_DAYS, MINUTE, activityMidnight, activityWindow } from '../functions/activityTime';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchStore } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';

export function useOverviewActivity(
  summary: () => WorkbenchSummary, presentation: WorkbenchPresentation, t: WorkbenchMessageResolver,
) {
  const preferences = useOverviewDisplayStore();
  const store = useWorkbenchStore();
  const saved = useWorkbenchViewStore().activityPosition;
  const { now: clock, historyTime } = useHistoryTime();
  const display = computed(() => preferences.display.activity);
  const layout = computed(() => display.value.view);
  const visibility = useDocumentVisibility();
  const today = computed(() => activityMidnight(clock.value));
  const selected = ref(saved && saved.day < today.value ? saved.day : null);
  const day = computed(() => selected.value ?? today.value);
  const days = ref(saved?.days ?? ACTIVITY_WEEK);
  const range = computed(() => activityWindow(layout.value, day.value, today.value, days.value));
  const result = shallowRef<WorkbenchActivity | null>(null);
  const failed = ref(false);
  const loading = ref(false);

  // 每个日期窗口独立排队。换日期或离开时既取消请求，也拒收已经进入解析阶段的旧响应。
  watch([range, visibility], ([query, visible], _, onCleanup) => {
    if (visible !== 'visible') return;
    const controller = new AbortController();
    const { signal } = controller;
    const previous = result.value;
    // 往前扩展清单时保留已经加载的行，滚动位置不会被短暂的骨架截掉。
    const extending = layout.value === 'log' && previous?.to === query.to
      && previous.from < today.value && previous.from > query.from;
    if (!extending && (previous?.to !== query.to || previous.from !== query.from)) {
      result.value = null;
      failed.value = false;
    }
    let reading = false;
    let again = false;
    async function read(): Promise<void> {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      loading.value = true;
      do {
        again = false;
        try {
          const activity = await readWorkbenchActivity(query, signal);
          if (signal.aborted) return;
          result.value = activity;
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
    const stop = watch(() => store.activityRevision, read);
    onCleanup(() => {
      stop();
      controller.abort();
    });
    void read();
  }, { immediate: true });

  // 共用历史时钟，每分钟才移动一次。刚开始的工作可能晚于本分钟的整分。
  const minute = computed(() => Math.floor(clock.value / MINUTE) * MINUTE);
  const now = computed(() => Math.max(minute.value, result.value?.generated_at ?? 0));
  const allDays = computed(() => result.value ? activityDays(result.value, summary(), now.value, presentation, t) : []);
  const visibleDays = computed(() => allDays.value.map(item => ({
    ...item, rows: visibleActivityRows(item, display.value.fields.ended),
  })).filter(item => item.rows.length));
  const sources = computed(() => {
    const current = summary().unavailable.filter(source => source === 'runs' || source === 'questions' || source === 'approvals');
    return [...new Set([...(result.value?.unavailable ?? []), ...current])];
  });
  const problem = computed(() => {
    if (failed.value && !result.value) return t('workbench.activity.failed');
    const stale = failed.value ? result.value : store.loadState === 'stale' ? summary() : null;
    if (stale) return t('workbench.stale', { time: historyTime(stale.generated_at) });
    if (!sources.value.length) return null;
    return t('workbench.partial', {
      sources: sources.value.map(source => t(`workbench.source.${source}`)).join(t('workbench.listSeparator')),
    });
  });
  const showOutputs = computed(() => display.value.fields.outputs && !sources.value.includes('progress'));
  /** 对话没读全时，列出来的只是一部分，页头和清单都不报数量。 */
  const complete = computed(() => !result.value?.truncated && sources.value.every(source => source === 'progress'));
  const totals = computed(() => {
    // 只数屏幕上列出的对话，关掉“已结束的”以后数字要和下面对得上。
    const item = visibleDays.value[0];
    return item && complete.value ? activitySummary(item, showOutputs.value, t) : '';
  });
  const empty = computed(() => {
    if (!result.value || visibleDays.value.length || problem.value || result.value.truncated) return null;
    if (allDays.value.some(item => item.rows.length)) return t('workbench.activity.filtered');
    return t(layout.value === 'timeline' ? 'workbench.activity.emptyDay' : 'workbench.activity.emptyPeriod');
  });

  function move(offset: -1 | 1): void {
    const next = activityMidnight(day.value, offset);
    selected.value = next < today.value ? next : null;
  }
  function earlier(): void {
    days.value = Math.min(MAX_ACTIVITY_DAYS, days.value + ACTIVITY_WEEK);
  }
  return {
    layout, display, today, day, days, now, visibleDays, showOutputs, result,
    move, earlier, loading, problem, complete, totals, empty,
  };
}
