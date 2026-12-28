import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchActivitySegment } from '@app/schemas/workbench';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import { workbenchScenarios } from '../testing/workbenchScenarios';
import { workbenchActivitySample } from '../testing/workbenchActivitySamples';
import { activityBars, activityDays, activityGroups, visibleActivityRows } from './activityProjection';
import { activityEndText } from './activityText';
import { activityLogWindow } from './activityRange';
import { activityMidnight, HOUR, MINUTE } from './activityTime';
import { activityAxis, activityTicks, positionActivityBars } from './activityTimeline';

const now = new Date(2026, 11, 20, 18, 30).getTime();
const from = activityMidnight(now);
const today = { from, to: activityMidnight(now, 1) };
const presentation: WorkbenchPresentation = {
  agentName: () => '', describeApprovalReason: () => null, describeNoticeReason: () => null,
  describeStep: step => step?.description ?? '',
};
const message = () => '';
function segment(start: number, end: number, outcome: WorkbenchActivitySegment['outcome'] = 'completed'): WorkbenchActivitySegment {
  return { run_id: 'one-run', started_at: start, ended_at: end, outcome, outputs: [] };
}

afterEach(() => vi.unstubAllEnvs());

describe('工作记录的日内投影', () => {
  it('同一次运行停下再继续，短间隔只合并条形，恰好五分钟仍分开，零时长也留下', () => {
    const bars = activityBars([
      segment(from, from + 10 * MINUTE, 'waiting'),
      segment(from + 14 * MINUTE, from + 20 * MINUTE),
      segment(from + 25 * MINUTE, from + 25 * MINUTE),
    ], today, now, false);
    expect(bars).toHaveLength(2);
    expect(bars[0]).toMatchObject({ start: from, end: from + 20 * MINUTE, work: 16 * MINUTE, totalWork: 16 * MINUTE });
    expect(bars[1]?.work).toBe(0);
  });

  it('跨零点各算各的工时，提示保留整段起止，尚未中断的那一天不标中断', () => {
    const parts = [segment(from - HOUR, from + 2 * HOUR, 'interrupted')];
    const previous = { from: activityMidnight(from, -1), to: from };
    expect(activityBars(parts, previous, now, false)[0]).toMatchObject({
      end: from, actualEnd: from + 2 * HOUR, work: HOUR, totalWork: 3 * HOUR, status: 'completed',
    });
    expect(activityBars(parts, today, now, false)[0]).toMatchObject({
      start: from, actualStart: from - HOUR, work: 2 * HOUR, status: 'interrupted',
    });
    expect(activityBars([segment(today.to, today.to)], today, now, false)).toEqual([]);
  });

  it('只有今天仍未答复的提问或命令才停下等你，工作时间止于停下时，已答复不再挂着', () => {
    const summary = workbenchScenarios.busy(now);
    const data = workbenchActivitySample(summary, today, 'busy', now);
    const [day] = activityDays(data, summary, now, presentation, message);
    if (!day) throw new Error('缺少当天数据');
    const active = visibleActivityRows(day, false);
    expect(active.filter(row => row.need).map(row => row.need?.need.kind).sort()).toEqual(['approval', 'question']);
    expect(active.find(row => row.need?.need.kind === 'question')?.work).toBe(47 * MINUTE);
    expect(active.every(row => row.status === 'running' || row.status === 'waiting')).toBe(true);
    const groups = activityGroups(day.rows);
    expect(groups[0]?.rows[0]?.status).toBe('running');
    const launch = groups.find(group => group.id === 'project-launch');
    expect(launch?.rows.map(row => row.status)).toEqual(['running', 'waiting', 'waiting', 'completed']);
    const [answered] = activityDays(data, workbenchScenarios.allHandled(now), now, presentation, message);
    expect(answered?.rows.some(row => row.status === 'waiting')).toBe(false);
    const [past] = activityDays(data, summary, today.to + HOUR, presentation, message);
    expect(past?.rows.some(row => row.need || row.status === 'running')).toBe(false);
  });

  it('清单覆盖本地日历日，夏令时的春季少一小时、秋季多一小时', () => {
    vi.stubEnv('TZ', 'America/New_York');
    for (const [month, day, hours] of [[2, 8, 23], [10, 1, 25]] as const) {
      const midnight = new Date(2026, month, day).getTime();
      expect(activityMidnight(midnight, 1) - midnight).toBe(hours * HOUR);
      const window = activityLogWindow(midnight);
      expect(window.to - window.from).toBe((6 * 24 + hours) * HOUR);
    }
  });

  it('清单按最近一次工作排，凌晨开工还在做的排最前，做过零点的当天写到 24:00', () => {
    const summary = workbenchScenarios.busy(now);
    const query = { from: activityMidnight(now, -1), to: today.to };
    const conversation = (id: string, segments: WorkbenchActivitySegment[]) => ({
      conversation_id: id, conversation_title: id, agent_id: null, project_id: 'project-launch', segments,
    });
    const days = activityDays({
      ...query, generated_at: now, truncated: false, previous_at: null, unavailable: [],
      conversations: [
        conversation('凌晨开工还在做', [segment(from + HOUR, from + 2 * HOUR), { ...segment(now - HOUR, now, 'running'), ended_at: null }]),
        conversation('下午做完', [segment(from + 15 * HOUR, from + 16 * HOUR)]),
        conversation('做过零点', [segment(from - HOUR, from + HOUR)]),
      ],
    }, summary, now, presentation, message);
    const texts = days.map(day => day.rows.map(row => [row.title, activityEndText(day, row, key => key)]));
    expect(texts).toEqual([
      [['凌晨开工还在做', 'workbench.activity.now'], ['下午做完', '16:00'], ['做过零点', '01:00']],
      [['做过零点', '24:00']],
    ]);
  });

  it('空的一天仍有日期，不能带入相邻日的对话', () => {
    const summary = workbenchScenarios.busy(now);
    const query = { from: activityMidnight(now, -4), to: activityMidnight(now, -3) };
    const data = workbenchActivitySample(summary, query, 'busy', now);
    expect(activityDays(data, summary, now, presentation, message)).toEqual([{ ...query, today: false, rows: [] }]);
  });

  it('窄窗口减少整点刻度，零时长的条也保留独立入口', () => {
    const summary = workbenchScenarios.busy(now);
    const query = { from: activityMidnight(now, -1), to: from };
    const [day] = activityDays(workbenchActivitySample(summary, query, 'busy', now), summary, now, presentation, message);
    if (!day) throw new Error('缺少前一天的记录');
    const narrow = activityAxis(day, now, 292);
    const ticks = activityTicks(narrow, day.from);
    expect(ticks.length).toBeLessThan(activityTicks({ ...narrow, width: 860 }, day.from).length);
    for (const [index, tick] of ticks.entries()) {
      expect(new Date(tick.time).getMinutes()).toBe(0);
      const previous = ticks[index - 1];
      if (previous) expect(tick.left - previous.left).toBeGreaterThanOrEqual(48);
    }
    const row = day.rows.find(item => item.bars.some(bar => bar.work === 0));
    if (!row) throw new Error('缺少零时长工作段');
    const bars = positionActivityBars(narrow, row, true);
    expect(bars.every(bar => bar.width > 0 && bar.left >= 0 && bar.end <= narrow.width)).toBe(true);
    expect(bars[1]?.left).toBeGreaterThanOrEqual(bars[0]?.end ?? 0);
  });
});
