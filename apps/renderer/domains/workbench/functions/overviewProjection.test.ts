import { describe, expect, it } from 'vitest';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { WORKBENCH_MESSAGE_FALLBACKS } from '../definitions/workbenchMessageCatalog';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import {
  buildIncomingRowKey,
  buildProjectFilterOptions,
  buildProjectProgress,
  collectProjectOverview,
  collectSortedQueueItems,
  computeStaleStatusDays,
  groupOverviewQueueItems,
  nextAfterCompletion,
} from './overviewProjection';
import { normalizeOverviewDisplay, resolveInitialOverviewEntry } from './overviewDisplay';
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
    const sorted = collectSortedQueueItems({ summary: busy, presentation, message, sort: 'priority',
      projectId: null, type: 'all', incomingEntries: [] });
    const groups = groupOverviewQueueItems(sorted, 'kind', { hasMoreIncoming: false, projectFilter: null });
    expect(groups.map(group => group.key)).toEqual(['blocking', 'decision', 'todo', 'review']);
    expect(groups.flatMap(group => group.items)).toEqual(sorted);
    expect(sorted).toHaveLength(30);
    const needs = sorted.flatMap(item => item.source === 'need' ? [item.needItem] : []);
    expect(needs[0]?.need.kind).toBe('question');
    expect(needs[1]?.supplement).toBe(presentation.describeApprovalReason('download_and_execute'));
    const review = needs.find(item => item.need.id === 'task-1');
    expect(review?.supplement).toBe(review?.need.kind === 'task' ? review.need.note : null);
  });

  it('同名项目分开，按等待时间决定首组；交付后跨组前进，末件退回上一件', () => {
    const busy = workbenchScenarios.busy(NOW);
    const summary = { ...busy, projects: busy.projects.map(project => ({ ...project, name: '同名项目' })) };
    const input = { summary, presentation, message, incomingEntries: [], projectId: null, type: 'all' } as const;
    const oldest = collectSortedQueueItems({ ...input, sort: 'oldest' });
    const newest = collectSortedQueueItems({ ...input, sort: 'newest' });
    expect(oldest[0]).toMatchObject({ needItem: { need: { id: 'task-2' } } });
    expect(newest[0]).toMatchObject({ needItem: { need: { kind: 'approval' } } });
    const groups = groupOverviewQueueItems(oldest, 'project', { hasMoreIncoming: false, projectFilter: null });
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

  it('合并队列默认阻塞与原待办等得久的在前、来件最新收到的在前，并支持项目重名区分与组尾续读标记', () => {
    const busy = workbenchScenarios.busy(NOW);
    const incoming = [
      {
        key: buildIncomingRowKey('project-launch', 'mail-old'),
        projectId: 'project-launch',
        itemId: 'mail-old',
        title: '较早的报价',
        source: 'email',
        sender: '甲',
        summary: '旧报价',
        direction: 'incoming' as const,
        receivedAt: NOW - 600_000,
        unread: false,
        handled: false,
      },
      {
        key: buildIncomingRowKey('project-launch', 'mail-new'),
        projectId: 'project-launch',
        itemId: 'mail-new',
        title: '   ',
        source: 'email',
        sender: null,
        summary: null,
        direction: 'outgoing' as const,
        receivedAt: NOW - 60_000,
        unread: true,
        handled: false,
      },
      {
        key: buildIncomingRowKey('deleted-project', 'mail-hidden'),
        projectId: 'deleted-project',
        itemId: 'mail-hidden',
        title: '不可见项目的来件',
        source: 'email',
        sender: null,
        summary: null,
        direction: 'incoming' as const,
        receivedAt: NOW,
        unread: true,
        handled: false,
      },
    ];

    const queue = collectSortedQueueItems({
      summary: busy,
      incomingEntries: incoming,
      presentation,
      message,
      sort: 'priority',
      projectId: null,
      type: 'all',
    });

    // 不可见项目的来件不进入列表；来件排在原生待办之后，且最新收到的在前。
    expect(queue.some(item => item.projectId === 'deleted-project')).toBe(false);
    const incomingRows = queue.filter(item => item.source === 'incoming');
    expect(incomingRows.map(item => item.itemId)).toEqual(['mail-new', 'mail-old']);
    expect(incomingRows[0]?.title).toBe('来件 · email');
    expect(incomingRows[0]?.outgoing).toBe(true);
    expect(queue[0]?.group).toBe('blocking');
    expect(queue[queue.length - 1]?.group).toBe('incoming');

    const byKind = groupOverviewQueueItems(queue, 'kind', { hasMoreIncoming: true, projectFilter: null });
    expect(byKind.find(group => group.key === 'incoming')?.hasMoreInGroup).toBe(true);
    expect(byKind.find(group => group.key === 'blocking')?.hasMoreInGroup).toBe(false);

    // 项目下拉对同名项目附加项目标识以供区分。
    const options = buildProjectFilterOptions(
      [
        { project_id: 'p-1', name: '采购' },
        { project_id: 'p-2', name: '采购' },
        { project_id: 'p-3', name: '调研' },
      ],
      'zh-CN',
      '全部项目',
    );
    expect(options.find(opt => opt.value === 'p-1')?.description).toBe('p-1');
    expect(options.find(opt => opt.value === 'p-2')?.description).toBe('p-2');
    expect(options.find(opt => opt.value === 'p-3')?.description).toBeUndefined();
  });

  it('旧偏好 inbox 在解析新三页枚举前迁入「等你处理 · 来件」，并保留原有排序和项目视图偏好', () => {
    const fromStartInbox = {
      start: 'inbox',
      last: 'projects',
      needs: { sort: 'oldest', group: 'project', fields: { note: false, project: true, kind: true, wait: true } },
      projects: { view: 'cards', sort: 'due', fields: { headline: true, count: true, due: true, updated: true, running: false, needs: false } },
    };
    expect(resolveInitialOverviewEntry(fromStartInbox)).toEqual({
      page: 'needs',
      filterIncoming: true,
      migratedLegacyInbox: true,
    });
    const normalizedStart = normalizeOverviewDisplay(fromStartInbox);
    expect(normalizedStart.start).toBe('needs');
    expect(normalizedStart.last).toBe('projects');
    expect(normalizedStart.needs.sort).toBe('oldest');
    expect(normalizedStart.projects.view).toBe('cards');

    const fromLastInbox = { start: 'last', last: 'inbox', projects: { view: 'cards' } };
    expect(resolveInitialOverviewEntry(fromLastInbox)).toEqual({
      page: 'needs',
      filterIncoming: true,
      migratedLegacyInbox: true,
    });
    const normalizedLast = normalizeOverviewDisplay(fromLastInbox);
    expect(normalizedLast.start).toBe('last');
    expect(normalizedLast.last).toBe('needs');
    expect(normalizedLast.projects.view).toBe('cards');

    // 启动页明确为 projects 时，即使 last 是旧值 inbox 也不应强切到来件。
    expect(resolveInitialOverviewEntry({ start: 'projects', last: 'inbox' })).toEqual({
      page: 'projects',
      filterIncoming: false,
      migratedLegacyInbox: true,
    });
  });
});
