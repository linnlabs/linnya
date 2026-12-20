import { describe, expect, it } from 'vitest';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { WORKBENCH_MESSAGE_FALLBACKS } from '../definitions/workbenchMessageCatalog';
import type { WorkbenchPresentation } from '../definitions/workbenchPresentation';
import {
  buildProjectProgress,
  collectProjectOverview,
  collectSinceYesterday,
  collectSortedNeeds,
  computeStaleStatusDays,
  extractFirstPlainSentence,
  groupOverviewNeeds,
  sliceNeedGroupItems,
  stripDocumentExtension,
} from './overviewProjection';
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

  it('无 status 时从进展文档摘录提取第一句纯文字，写超过 3 天的状态计算天数', () => {
    expect(extractFirstPlainSentence('# 概览\n\n**发布定在 11 月底**，目前按[计划](https://example.com)推进。第二句不取。'))
      .toBe('发布定在 11 月底，目前按计划推进。');
    expect(extractFirstPlainSentence(null)).toBeNull();
    expect(extractFirstPlainSentence('   \n  ')).toBeNull();

    expect(computeStaleStatusDays(NOW - 3 * DAY, NOW)).toBeNull();
    expect(computeStaleStatusDays(NOW - 5 * DAY, NOW)).toBe(5);
  });

  it('待办按停下等你、决策、接手、验收排序并分组，同类等待更久的排前', () => {
    const busy = workbenchScenarios.busy(NOW);
    const sorted = collectSortedNeeds(busy, presentation, message);
    expect(sorted.map(item => item.priorityTier)).toEqual([...sorted.map(item => item.priorityTier)].sort((a, b) => a - b));

    const groups = groupOverviewNeeds(sorted, message);
    expect(groups.map(group => group.key)).toEqual(['blocking', 'decision', 'handoff', 'review']);
    expect(groups[0]?.warningDot).toBe(true);
    expect(groups.slice(1).every(group => !group.warningDot)).toBe(true);
    expect(groups.find(group => group.key === 'review')?.defaultVisibleCount).toBe(4);
  });

  it('右栏分组只剩 1 条溢出时直接展开不折叠，2 条及以上才折叠并可展开', () => {
    const busy = workbenchScenarios.busy(NOW);
    const reviewGroup = groupOverviewNeeds(collectSortedNeeds(busy, presentation, message), message)
      .find(group => group.key === 'review');
    if (!reviewGroup) throw new Error('missing review group');

    // 4 条：全展开，无按钮
    const four = sliceNeedGroupItems({ ...reviewGroup, items: reviewGroup.items.slice(0, 4) }, false);
    expect(four.visible).toHaveLength(4);
    expect(four.hiddenCount).toBe(0);

    // 5 条（只多 1 条）：不出现“再显示 1 件”，直接全部显示
    const five = sliceNeedGroupItems({ ...reviewGroup, items: reviewGroup.items.slice(0, 5) }, false);
    expect(five.visible).toHaveLength(5);
    expect(five.hiddenCount).toBe(0);

    // 6 条（多 2 条）：折叠 2 条，展开后显示全部 6 条
    const sixItems = [...reviewGroup.items, ...reviewGroup.items].slice(0, 6);
    const sixCollapsed = sliceNeedGroupItems({ ...reviewGroup, items: sixItems }, false);
    expect(sixCollapsed.visible).toHaveLength(4);
    expect(sixCollapsed.hiddenCount).toBe(2);

    const sixExpanded = sliceNeedGroupItems({ ...reviewGroup, items: sixItems }, true);
    expect(sixExpanded.visible).toHaveLength(6);
    expect(sixExpanded.hiddenCount).toBe(0);
  });

  it('昨天以来只收集 at >= since 的产出并去重项目块底行已展示的文档', () => {
    const busy = workbenchScenarios.busy(NOW);
    const split = collectProjectOverview(busy, presentation, message);
    const yesterday = collectSinceYesterday(busy, split.shownFootOutputKeys, 3);

    expect(yesterday.completedCount).toBe(8);
    expect(yesterday.recentOutputCount).toBe(6);
    expect(yesterday.outputs.length).toBeLessThanOrEqual(3);
    for (const item of yesterday.outputs) {
      expect(item.at).toBeGreaterThanOrEqual(busy.since);
      expect(split.shownFootOutputKeys.has(item.key)).toBe(false);
    }
    expect(stripDocumentExtension('竞品免费额度对比.md')).toBe('竞品免费额度对比');
  });

  it('项目列表按严重度（off_track -> at_risk -> on_track -> null）排序', () => {
    const busy = workbenchScenarios.busy(NOW);
    const split = collectProjectOverview(busy, presentation, message);
    expect(split.active.map(item => item.health)).toEqual(['off_track', 'at_risk', 'on_track', null]);
  });
});
