import { describe, expect, it } from 'vitest';
import type { ToolPresentationProjectorInput } from '../../../ui/tools/types';

import { projectSingleSubrunPresentation } from '../functions/projectSingleSubrunPresentation';

function input(
  overrides: Partial<ToolPresentationProjectorInput> = {}
): ToolPresentationProjectorInput {
  return {
    sourceToolName: 'subagent',
    uiKey: 'subagent',
    args: { description: '整理材料', prompt: '读取并整理材料' },
    result: undefined,
    status: 'loading',
    phase: 'start',
    ...overrides,
  };
}

describe('projectSingleSubrunPresentation', () => {
  it('父工具尚无 terminal result 时从正式 summary 接纳唯一 child 身份', () => {
    expect(
      projectSingleSubrunPresentation(
        input({
          subrunSummary: {
            subrun_ids: ['subrun-live'],
            event_counts: { 'subrun-live': 1 },
          },
        })
      )
    ).toEqual({
      data: {
        description: '整理材料',
        status: 'loading',
        subagentType: 'general',
        subrunId: 'subrun-live',
      },
      title: {
        text: {
          key: 'conversation.tool.subrun.title',
          fallback: '子任务 · {description}',
          params: { description: '整理材料' },
        },
      },
    });
  });

  it('带退役材料参数的历史卡仍可展示，不把材料声明当作新的交接执行', () => {
    const projection = projectSingleSubrunPresentation(
      input({
        args: {
          description: '核查原稿',
          prompt: '仅核查 workspace:/draft.md',
          input_documents: ['workspace:/draft.md'],
        },
        status: 'success',
        phase: 'complete',
        result: {
          data: {
            description: '核查原稿',
            subagent_type: 'general',
            model_id: 'historical-model',
            subrun_ids: ['historical-child'],
            status: 'completed',
            final_answer: '已保存核查',
            artifacts: ['workspace:review-document'],
          },
          observation: '已完成',
        },
      })
    );
    expect(projection.data).toMatchObject({
      description: '核查原稿',
      modelId: 'historical-model',
      subrunId: 'historical-child',
      outcome: 'completed',
    });
  });

  it('等待中的用户 Agent 子任务从 agent_name 取名字，不带编号', () => {
    const projection = projectSingleSubrunPresentation(input({
      args: { description: '审稿', prompt: '通读发布稿', agent_name: '审稿' },
      subrunSummary: { subrun_ids: ['subrun-review'], event_counts: { 'subrun-review': 1 } },
    }));
    expect(projection.data).toMatchObject({
      description: '审稿',
      status: 'loading',
      subagentType: 'custom_agent',
      subrunId: 'subrun-review',
      agent: { name: '审稿' },
    });
    expect(projection.data.agent).not.toHaveProperty('id');
  });

  it('失败的用户 Agent 子任务仍保留 args 里的名字', () => {
    const projection = projectSingleSubrunPresentation(input({
      args: { description: '查证', prompt: '核对数字', agent_name: '查证' },
      status: 'error',
      phase: 'error',
    }));
    expect(projection.data).toMatchObject({
      status: 'error',
      subagentType: 'custom_agent',
      agent: { name: '查证' },
    });
  });

  it('成功的用户 Agent 子任务带上结果里的编号与名字', () => {
    const projection = projectSingleSubrunPresentation(input({
      args: { description: '审稿', prompt: '通读发布稿', agent_name: '审稿' },
      status: 'success',
      phase: 'complete',
      result: {
        data: {
          description: '审稿',
          subagent_type: 'custom_agent',
          agent: { id: 'custom:review-1', name: '审稿' },
          model_id: 'model-review',
          subrun_ids: ['subrun-review'],
          status: 'completed',
          final_answer: '改好了',
          artifacts: [],
        },
        observation: '完成',
      },
    }));
    expect(projection.data.agent).toEqual({ id: 'custom:review-1', name: '审稿' });
  });

  it('内置子任务没有 Agent 字段', () => {
    const projection = projectSingleSubrunPresentation(input({
      args: { description: '整理材料', prompt: '读取并整理材料', subagent_type: 'general' },
      status: 'success',
      phase: 'complete',
      result: {
        data: {
          description: '整理材料',
          subagent_type: 'general',
          model_id: 'model-general',
          subrun_ids: ['subrun-general'],
          status: 'completed',
          final_answer: '整理好了',
          artifacts: [],
        },
        observation: '完成',
      },
    }));
    expect(projection.data).not.toHaveProperty('agent');
  });

  it('terminal result 与 summary 必须声明同一个 child', () => {
    expect(() =>
      projectSingleSubrunPresentation(
        input({
          status: 'success',
          phase: 'complete',
          subrunSummary: {
            subrun_ids: ['subrun-summary'],
            event_counts: { 'subrun-summary': 2 },
          },
          result: {
            data: {
              description: '整理材料',
              subagent_type: 'general',
              model_id: 'model-subagent-test',
              subrun_ids: ['subrun-result'],
              status: 'completed',
              final_answer: '完成',
              artifacts: [],
            },
            observation: '完成',
          },
        })
      )
    ).toThrow('[SUBRUN_SINGLE_IDENTITY_CONFLICT]');
  });

  it('拒绝退役工具名进入 canonical subagent 展示入口', () => {
    expect(() =>
      projectSingleSubrunPresentation(
        input({
          sourceToolName: 'delegate',
          uiKey: 'delegate',
        })
      )
    ).toThrow('Unsupported single subrun presentation');
  });
});
