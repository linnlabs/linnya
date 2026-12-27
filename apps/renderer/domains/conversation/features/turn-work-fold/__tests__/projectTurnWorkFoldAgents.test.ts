import { describe, expect, it } from 'vitest';
import { createTestToolMessage, createTestUserMessage } from '../../../testing/functions/createConversationTestMessage';
import { projectTurnWorkFoldAgents } from '../functions/projectTurnWorkFoldAgents';

describe('projectTurnWorkFoldAgents', () => {
  it('按消息顺序收集成功子任务结果里的 Agent，并按编号或名字去重', () => {
    const summary = projectTurnWorkFoldAgents([
      createTestToolMessage({
        id: 't1',
        metadata: {
          tool_name: 'subagent',
          status: 'success',
          args: { description: '审稿', prompt: '通读', agent_name: '审稿' },
          data: {
            description: '审稿',
            subagent_type: 'custom_agent',
            agent: { id: 'custom:review-1', name: '审稿' },
            model_id: 'model-1',
            subrun_ids: ['sub-1'],
            status: 'completed',
            final_answer: '完成',
            artifacts: [],
          },
        },
        content: '完成',
      }),
      createTestToolMessage({
        id: 't2',
        metadata: {
          tool_name: 'subagent',
          status: 'success',
          args: { description: '再审', prompt: '复核', agent_name: '审稿' },
          data: {
            description: '再审',
            subagent_type: 'custom_agent',
            agent: { id: 'custom:review-1', name: '审稿' },
            model_id: 'model-1',
            subrun_ids: ['sub-2'],
            status: 'completed',
            final_answer: '完成',
            artifacts: [],
          },
        },
        content: '完成',
      }),
      createTestToolMessage({
        id: 't3',
        metadata: {
          tool_name: 'subagent',
          status: 'success',
          args: { description: '查证', prompt: '核对', agent_name: '查证' },
          data: {
            description: '查证',
            subagent_type: 'custom_agent',
            agent: { id: 'custom:check-2', name: '查证' },
            model_id: 'model-1',
            subrun_ids: ['sub-3'],
            status: 'completed',
            final_answer: '完成',
            artifacts: [],
          },
        },
        content: '完成',
      }),
    ]);
    expect(summary).toEqual({
      visible: [
        { agentId: 'custom:review-1', name: '审稿' },
        { agentId: 'custom:check-2', name: '查证' },
      ],
      totalCount: 2,
    });
  });

  it('运行中的子任务只知道名字时也计入，并继续去重', () => {
    const summary = projectTurnWorkFoldAgents([
      createTestToolMessage({
        id: 't1',
        metadata: {
          tool_name: 'subagent',
          status: 'loading',
          args: { description: '查证', prompt: '核对', agent_name: '查证' },
        },
      }),
      createTestToolMessage({
        id: 't2',
        metadata: {
          tool_name: 'subagent',
          status: 'loading',
          args: { description: '查证', prompt: '再核对', agent_name: '查证' },
        },
      }),
      createTestToolMessage({
        id: 't3',
        metadata: {
          tool_name: 'subagent',
          status: 'loading',
          args: { description: '排版', prompt: '调整', agent_name: '排版' },
        },
      }),
    ]);
    expect(summary).toEqual({
      visible: [
        { agentId: null, name: '查证' },
        { agentId: null, name: '排版' },
      ],
      totalCount: 2,
    });
  });

  it('超过 3 个时只显示前 3 个，但保留总人数', () => {
    const summary = projectTurnWorkFoldAgents(
      ['甲', '乙', '丙', '丁', '戊'].map((name, index) => createTestToolMessage({
        id: `t${index}`,
        metadata: {
          tool_name: 'subagent',
          status: 'loading',
          args: { description: name, prompt: '干活', agent_name: name },
        },
      })),
    );
    expect(summary.visible.map(agent => agent.name)).toEqual(['甲', '乙', '丙']);
    expect(summary.totalCount).toBe(5);
  });

  it('@ 了但没有派出去时不显示', () => {
    const summary = projectTurnWorkFoldAgents([
      createTestUserMessage({
        id: 'u1',
        metadata: {
          mentioned_agents: [
            { agent_id: 'custom:review-1', name: '审稿' },
            { agent_id: 'custom:check-2', name: '查证' },
          ],
        },
      }),
      createTestToolMessage({
        id: 't1',
        metadata: {
          tool_name: 'subagent',
          status: 'error',
          args: { description: '审稿', prompt: '通读', agent_name: '审稿' },
          error: '找不到 Agent',
        },
      }),
    ]);
    expect(summary).toEqual({ visible: [], totalCount: 0 });
  });
});
