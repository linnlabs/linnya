import { describe, expect, it } from 'vitest';
import type { ToolPresentationProjectorInput } from '@linnya/plugin-host-contract/renderer/toolUi';
import {
  projectSlidesDirectionPresentation,
  projectSlidesInspectPresentation,
  projectSlidesPlanPresentation,
} from './projectSlidesToolPresentation';

const planArgs = {
  title: '经营复盘',
  audience: '管理层',
  visualDirection: {
    concept: '克制可信的经营分析风。',
    composition: '高密度证据页与留白结论页交替。',
    signature: '每章使用一次超大结论数字。',
  },
  pages: [
    { title: '核心结论', content: '先说明经营判断，再列出关键证据。' },
  ],
};

describe('projectSlidesPlanPresentation', () => {
  it('等待审批时从工具结果读取封面版本，参数里只有文稿路径', () => {
    const look = {
      presentation: 'workspace:/经营复盘.slides',
      palette: { backgrounds: ['#FFFFFF'], ink: '#111111', accents: ['#E3332B'] },
      fonts: ['Microsoft YaHei'],
    };
    const projected = projectSlidesPlanPresentation({
      sourceToolName: 'ppt_plan',
      uiKey: 'ppt_plan',
      toolCallId: 'call-plan-cover',
      args: { ...planArgs, look },
      result: {
        data: {
          ...planArgs,
          pageCount: 1,
          pages: [{ slideNumber: 1, ...planArgs.pages[0] }],
          look: {
            palette: look.palette,
            fonts: look.fonts,
            cover: { presentationId: 'pres-1', versionId: 'ver-1' },
          },
        },
      },
      status: 'loading',
      phase: 'start',
    });
    expect(projected.data.plan?.look?.cover).toEqual({ presentationId: 'pres-1', versionId: 'ver-1' });
  });

  it('批准回复应从原始参数恢复计划，而不是把 action 结果当作计划', () => {
    expect(projectSlidesPlanPresentation({
      sourceToolName: 'ppt_plan',
      uiKey: 'ppt_plan',
      toolCallId: 'call-plan-approved',
      args: planArgs,
      result: {
        data: { action: 'approve' },
        observation: '用户已批准本次 ppt_plan 交互',
      },
      interaction: {
        status: 'approved',
        submittedAt: 123,
        response: { action: 'approve' },
      },
      status: 'success',
      phase: 'complete',
    })).toMatchObject({
      data: {
        plan: {
          title: '经营复盘',
          pageCount: 1,
          pages: [{ slideNumber: 1, title: '核心结论' }],
        },
        interaction: { status: 'approved', submittedAt: 123 },
      },
    });
  });

  it('修改回复应保留原始计划，并从交互响应读取用户修改后的计划', () => {
    const modifiedPlan = {
      title: '经营复盘（修订）',
      pageCount: 1,
      audience: '管理层',
      visualDirection: planArgs.visualDirection,
      pages: [
        { slideNumber: 1, title: '修订后的结论', content: '强化核心判断和证据。' },
      ],
    };

    expect(projectSlidesPlanPresentation({
      sourceToolName: 'ppt_plan',
      uiKey: 'ppt_plan',
      toolCallId: 'call-plan-modified',
      args: planArgs,
      result: {
        data: { action: 'modify', plan: modifiedPlan, notes: '强化结论' },
        observation: '用户已修改本次 ppt_plan 交互',
      },
      interaction: {
        status: 'modified',
        submittedAt: 456,
        response: { action: 'modify', plan: modifiedPlan, notes: '强化结论' },
      },
      status: 'success',
      phase: 'complete',
    })).toMatchObject({
      data: {
        plan: { title: '经营复盘' },
        interaction: {
          status: 'modified',
          submittedAt: 456,
          notes: '强化结论',
          modifiedPlan: { title: '经营复盘（修订）' },
        },
      },
    });
  });
});

describe('projectSlidesInspectPresentation', () => {
  it('从持久化消息合同恢复 inspect presentation，不要求执行期 preview meta', () => {
    const input: ToolPresentationProjectorInput = {
      sourceToolName: 'ppt_inspect',
      uiKey: 'ppt_inspect',
      toolCallId: 'call-inspect',
      args: { locator: 'workspace:/经营复盘.slides' },
      result: {
        data: {
          artifact: {
            presentationId: 'ppt-current',
            versionId: 'version-current',
            slideCount: 1,
          },
          document: { title: '经营复盘', locator: 'workspace:/经营复盘.slides' },
          selection: {
            requestedSlideNumbers: [1],
            shownSlideNumbers: [1],
            truncated: false,
          },
          pages: [
            { slideNumber: 1, layoutKey: 'content', elementCount: 8, editableTargetCount: 6 },
          ],
          buildStatus: { state: 'ready' },
          findingSummary: {
            rawFindingCount: 1,
            uniqueFindingCount: 1,
            rootGroupCount: 1,
            p0Count: 1,
            p1Count: 0,
            p2Count: 0,
          },
        },
        observation: 'Slides inspection\n1 个问题',
      },
      status: 'success',
      phase: 'complete',
    };

    expect(projectSlidesInspectPresentation(input)).toMatchObject({
      data: {
        kind: 'inspect',
        presentationId: 'ppt-current',
        title: '经营复盘',
        slideCount: 1,
      },
    });
  });
});

describe('projectSlidesDirectionPresentation', () => {
  const base = { sourceToolName: 'ppt_direction', uiKey: 'ppt_direction', toolCallId: 'call-direction', args: {} } as const;

  it('发出灵感时标题带灵感名称，卡片显示一句话', () => {
    const projected = projectSlidesDirectionPresentation({
      ...base,
      status: 'success',
      phase: 'complete',
      result: {
        data: {
          kind: 'inspiration',
          drawId: 'seed-1',
          scenario: 'culture',
          boldness: 'balanced',
          inspiration: { id: 'exhibit-dark', version: 1, name: '展厅暗场', summary: '深色展厅，实物在聚光下。' },
          cover: { id: 'spotlight', name: '聚光主体' },
          alternatives: [],
          rejectedIds: [],
        },
        observation: '…',
      },
    });
    expect(projected.title?.text).toMatchObject({ key: 'slides.tool.title.directionFoundNamed', params: { name: '展厅暗场' } });
    expect(projected.data.summary).toBe('深色展厅，实物在聚光下。');
  });

  it('发出手法或改版前的历史结果时只显示“发现灵感”，不报错', () => {
    for (const data of [{ kind: 'card', drawId: 'x' }, { drawId: 'old', card: { id: 'c', name: '旧卡' } }]) {
      const projected = projectSlidesDirectionPresentation({ ...base, status: 'success', phase: 'complete', result: { data, observation: '…' } });
      expect(projected.title?.text).toMatchObject({ key: 'slides.tool.title.directionFound' });
      expect(projected.data.summary).toBeNull();
    }
  });

  it('进行中显示“寻找灵感”', () => {
    const projected = projectSlidesDirectionPresentation({ ...base, status: 'loading', phase: 'start', result: undefined });
    expect(projected.title?.text).toMatchObject({ key: 'slides.tool.title.direction' });
  });
});
