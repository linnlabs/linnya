import { describe, expect, it } from 'vitest';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { WORKBENCH_MESSAGE_FALLBACKS } from '../definitions/workbenchMessageCatalog';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import {
  buildProjectProgress,
  collectProjectOverview,
  collectSortedNeeds,
  computeStaleStatusDays,
  groupOverviewNeeds,
  nextAfterCompletion,
} from './overviewProjection';
import { isQuietUncertain } from './workbenchProjects';
import { workbenchScenarios } from '../testing/workbenchScenarios';

const NOW = Date.UTC(2026, 5, 1, 10, 0);
const DAY = 24 * 60 * 60 * 1_000;

const message: WorkbenchMessageResolver = (key, params) => {
  let text: string = WORKBENCH_MESSAGE_FALLBACKS[key];
  if (!params) return text;
  for (const [k, v] of Object.entries(params)) {
    text = text.replace(`{${k}}`, String(v));
  }
  return text;
};

const presentation: WorkbenchPresentation = {
  agentName: () => 'Agent',
  describeStep: step => (step?.description ?? (step ? `正在执行 ${step.tool_name}` : '正在思考')),
  describeApprovalReason: code => (code === 'download_and_execute' ? '下载并执行外部包' : null),
  describeNoticeReason: () => null,
};

describe('overviewProjection', () => {
  it('仅进展来源未读取时也不能断定项目没有新动静', () => {
    expect(isQuietUncertain(['progress'])).toBe(true);
    expect(isQuietUncertain([])).toBe(false);
  });

  it('项目进度总数按 counts 各项相加（不含已取消）并透出逾期与 3 天内到期数量', () => {
    const busy = workbenchScenarios.busy(NOW);
    const launch = busy.projects.find(p => p.project_id === 'project-launch');
    if (!launch) throw new Error('missing project-launch');
    const progress = buildProjectProgress(launch);
    expect(progress).toEqual({
      state: 'ready',
      done: 41,
      total: 2 + 14 + 3 + 3 + 41 + 0,
      ratio: 41 / 63,
      overdueCount: 2,
      dueSoonCount: 4,
    });

    const writing = busy.projects.find(p => p.project_id === 'project-writing');
    if (!writing) throw new Error('missing project-writing');
    expect(buildProjectProgress(writing)).toBeNull();
  });

  it('三天内的状态不额外提示，超过三天保留上次更新天数', () => {
    expect(computeStaleStatusDays(NOW - 3 * DAY, NOW)).toBeNull();
    expect(computeStaleStatusDays(NOW - 3 * DAY - 1, NOW)).toBe(3);
    expect(computeStaleStatusDays(NOW - 5 * DAY, NOW)).toBe(5);
  });

  it('默认停下的在前，同类等得久的在前，按类型分组不截断验收清单', () => {
    const busy = workbenchScenarios.thirtyNeeds(NOW);
    const sorted = collectSortedNeeds(busy, presentation, message, 'priority');
    const groups = groupOverviewNeeds(sorted, 'kind');
    expect(groups.map(group => group.key)).toEqual(['blocking', 'decision', 'handoff', 'review']);
    expect(groups.flatMap(group => group.items)).toEqual(sorted);
    expect(sorted).toHaveLength(30);
    expect(sorted[0]?.need.kind).toBe('question');
    expect(sorted[1]?.supplement).toBe(presentation.describeApprovalReason('download_and_execute'));
    const review = sorted.find(item => item.need.id === 'task-1');
    expect(review?.supplement).toBe(review?.need.kind === 'task' ? review.need.note : null);
  });

  it('同名项目分开，按等待时间决定首组；交付后跨组前进，末件退回上一件', () => {
    const busy = workbenchScenarios.busy(NOW);
    const summary = { ...busy, projects: busy.projects.map(project => ({ ...project, name: '同名项目' })) };
    const oldest = collectSortedNeeds(summary, presentation, message, 'oldest');
    const newest = collectSortedNeeds(summary, presentation, message, 'newest');
    expect(oldest[0]?.need.id).toBe('task-2');
    expect(newest[0]?.need.kind).toBe('approval');
    const groups = groupOverviewNeeds(oldest, 'project');
    expect(groups.map(group => group.key)).toEqual(['project-launch', 'project-portal']);
    const ordered = groups.flatMap(group => group.items);
    const boundary = ordered.findIndex(item => item.key === 'project-launch:approval:approval-1');
    const last = ordered.length - 1;
    expect(nextAfterCompletion(ordered, boundary, boundary)).toEqual(groups[1]?.items[0]);
    expect(nextAfterCompletion(ordered, last, last)).toEqual(ordered[last - 1]);
    expect(nextAfterCompletion(ordered.slice(0, last), -1, last)).toEqual(ordered[last - 1]);
    expect(nextAfterCompletion([], -1, 0)).toBeUndefined();
  });

  it('问题排序沿用状态优先级，最近动静按时间，到期先看逾期，名称按当前语言自然排序', () => {
    const busy = workbenchScenarios.busy(NOW);
    const [launch, portal] = busy.projects;
    if (!launch || !portal) throw new Error('场景缺少项目');
    const projects = [
      { ...launch, name: 'Project 2', last_active_at: NOW },
      { ...portal, name: 'Project 10', last_active_at: NOW - DAY },
    ];
    expect(collectProjectOverview(busy, 'risk', 'zh-CN', message).active.map(item => item.health))
      .toEqual(['off_track', 'at_risk', 'on_track', null]);
    const first = (sort: 'due' | 'recent' | 'name') =>
      collectProjectOverview({ ...busy, projects }, sort, 'en-US', message).active[0]?.project.name;
    expect(first('due')).toBe('Project 10');
    expect(first('recent')).toBe('Project 2');
    expect(first('name')).toBe('Project 2');
  });
});
