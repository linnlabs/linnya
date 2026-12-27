import { computed, ref, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchActivity, WorkbenchSummary } from '@app/schemas/workbench';
import { readWorkbenchActivity, readWorkbenchActivityTotals } from '../adapters/workbenchClient';
import type { ActivityScale } from '../definitions/overviewDisplay';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import type { ActivityExpansion, ActivityPosition } from '../definitions/workbenchState';
import { activityDays, activitySummary, visibleActivityRows } from '../functions/activityProjection';
import { ACTIVITY_BUCKETS, activityLogWindow, activityRange } from '../functions/activityRange';
import { activityTotalsText } from '../functions/activityRangeText';
import { MINUTE, activityMidnight } from '../functions/activityTime';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchStore } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import { refreshWorkbench } from './refreshWorkbench';
import { useOlderPages } from './useOlderPages';
import { useWindowRead } from './useWindowRead';

export function useOverviewActivity(
  summary: () => WorkbenchSummary, presentation: WorkbenchPresentation, t: WorkbenchMessageResolver,
) {
  const preferences = useOverviewDisplayStore();
  const store = useWorkbenchStore();
  const saved = useWorkbenchViewStore().activityPosition;
  const { now: clock, historyTime } = useHistoryTime();
  const display = computed(() => preferences.display.activity);
  const layout = computed(() => display.value.view);
  const scale = computed(() => preferences.display.scale);
  const today = computed(() => activityMidnight(clock.value));
  /** 用户选的日子。为空表示一直看到今天，过了零点自动换成新的一天。 */
  const selected = ref(saved?.day ?? null);
  const log = computed(() => layout.value === 'log');
  // 清单没有长短之分，选日期等于选从哪天开始往前看。
  const range = computed(() => activityRange(log.value ? 'day' : scale.value, selected.value, today.value));
  // 查询只依赖两头的时刻。在同一段里改选另一天时窗口没变，不能清空重读。
  const from = computed(() => range.value.from);
  const to = computed(() => range.value.to);

  const segments = useWindowRead(computed(() => {
    if (log.value) return activityLogWindow(from.value);
    return scale.value === 'day' ? { from: from.value, to: to.value } : null;
  }), readWorkbenchActivity);
  const totalsQuery = computed(() => log.value || scale.value === 'day' ? null : {
    from: from.value, to: to.value, bucket: ACTIVITY_BUCKETS[scale.value],
  });
  const chart = useWindowRead(totalsQuery, readWorkbenchActivityTotals);

  // 只有最近一段会变。更早的几段读过就留着，跟着失效信号反复重读没有意义。
  const older = useOlderPages((before: number | null, signal) => readWorkbenchActivity(activityLogWindow(before ?? today.value), signal));
  watch([log, from, () => display.value.fields.ended], older.reset);
  const pages = computed<readonly WorkbenchActivity[]>(() => segments.result.value
    ? [segments.result.value, ...older.pages.value] : []);
  // 正在工作和停下等你都只属于今天。隐藏已结束的以后，往前读多少页也不会多出一行。
  const earliest = computed(() => log.value && display.value.fields.ended
    ? pages.value[pages.value.length - 1]?.previous_at ?? null : null);
  function loadOlder(): void {
    if (earliest.value !== null) void older.load(earliest.value);
  }

  const active = computed(() => totalsQuery.value ? chart : segments);
  const result = computed(() => active.value.result.value);
  const failed = computed(() => active.value.failed.value);
  const loading = computed(() => active.value.loading.value);

  // 共用历史时钟，每分钟才移动一次。刚开始的工作可能晚于本分钟的整分。
  const minute = computed(() => Math.floor(clock.value / MINUTE) * MINUTE);
  const now = computed(() => Math.max(minute.value, segments.result.value?.generated_at ?? 0));
  const allDays = computed(() => pages.value.flatMap(page => activityDays(page, summary(), now.value, presentation, t)));
  const visibleDays = computed(() => allDays.value.map(item => ({
    ...item, rows: visibleActivityRows(item, display.value.fields.ended),
  })).filter(item => item.rows.length));

  const sources = computed(() => {
    const current = summary().unavailable.filter(source => source === 'runs' || source === 'questions' || source === 'approvals');
    const read = [result.value, ...older.pages.value].flatMap(page => page?.unavailable ?? []);
    return [...new Set([...read, ...current])];
  });
  const problem = computed(() => {
    if (failed.value && !result.value) return t('workbench.activity.failed');
    const stale = failed.value ? result.value : store.loadState === 'stale' ? summary() : null;
    if (stale) return t('workbench.stale', { time: historyTime(stale.generated_at) });
    if (older.failed.value) return t('workbench.activity.olderFailed');
    if (!sources.value.length) return null;
    return t('workbench.partial', {
      sources: sources.value.map(source => t(`workbench.source.${source}`)).join(t('workbench.listSeparator')),
    });
  });
  const showOutputs = computed(() => display.value.fields.outputs && !sources.value.includes('progress'));
  const truncated = computed(() => pages.value.some(page => page.truncated));
  /** 对话没读全时，列出来的只是一部分，页头和清单都不报数量。 */
  const complete = computed(() => !truncated.value && sources.value.every(source => source === 'progress'));
  const totals = computed(() => {
    if (log.value || !complete.value) return '';
    if (chart.result.value) return activityTotalsText(chart.result.value, showOutputs.value, t);
    // 只数屏幕上列出的对话，关掉“已结束的”以后数字要和下面对得上。
    const item = visibleDays.value[0];
    return item ? activitySummary(item, showOutputs.value, t) : '';
  });
  const empty = computed(() => {
    if (!result.value || failed.value || !complete.value) return null;
    if (chart.result.value) return chart.result.value.rows.length ? null : t('workbench.activity.emptyPeriod');
    if (visibleDays.value.length || earliest.value !== null) return null;
    if (allDays.value.some(item => item.rows.length)) return t('workbench.activity.filtered');
    return t(log.value ? 'workbench.activity.emptyPeriod' : 'workbench.activity.emptyDay');
  });

  function select(day: number | null): void {
    selected.value = day === null || day >= today.value ? null : day;
  }
  function move(offset: -1 | 1): void {
    const target = offset < 0 ? range.value.previous : range.value.next;
    // 翻到今天所在的那一段就回到“最近”，以后跟着日子走。
    selected.value = target === null || activityRange(scale.value, target, today.value).recent ? null : target;
  }
  function setScale(next: ActivityScale): void {
    preferences.update({ scale: next });
  }
  /** 从一格看进去：一年的一格是一周，其余都落到那一天。 */
  function drill(at: number): void {
    setScale(scale.value === 'year' ? 'week' : 'day');
    select(activityMidnight(at));
  }
  function retry(): void {
    if (older.failed.value) loadOlder();
    else void refreshWorkbench();
  }

  const expanded = ref<ActivityPosition['expanded']>(saved?.expanded ?? {});
  function expand(projectId: string, next: ActivityExpansion | null): void {
    const others = Object.entries(expanded.value).filter(([id]) => id !== projectId);
    expanded.value = Object.fromEntries(next ? [...others, [projectId, next]] : others);
  }
  function position(scrollTop: number): ActivityPosition {
    return { day: selected.value, expanded: expanded.value, scrollTop };
  }

  return {
    layout, scale, display, today, selected, range, now, visibleDays, showOutputs, result,
    chart: chart.result, totalsQuery, expanded, expand,
    earliest, loadOlder, olderPages: older.pages, olderLoading: older.loading, olderFailed: older.failed,
    select, move, setScale, drill, retry, position, loading, problem, truncated, complete, totals, empty,
  };
}
