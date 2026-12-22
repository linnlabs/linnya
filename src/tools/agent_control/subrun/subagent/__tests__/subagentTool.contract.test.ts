import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubagentResultSchema } from '@app/schemas';
import { createToolContextFixture } from '@linnlabs/linnkit/testkit';
import {
  createToolOutputEvent,
  type RuntimeEvent,
  type SerializableJsonRecord,
} from '@linnlabs/linnkit/contracts';

import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { ensureBuiltinBackendPluginsRegistered } from 'src/app-hosts/linnya/plugin-registry/builtin';
import type { PluginBackendContribution } from 'src/app-hosts/linnya/plugin-registry/types';
import type { ToolContext } from 'src/tools/types';
import {
  clearUserAgentDefinitionSourceForTest,
  registerUserAgentDefinitionSource,
} from 'src/app-hosts/linnya/agent-registry/userAgentDefinitionSource';
import { SubagentTool } from '../subagentTool';

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

function makeContext(patch: Partial<ToolContext> = {}): ToolContext {
  return createToolContextFixture({
    conversationId: 'conv_test',
    turnId: 'turn_test',
    historyEvents: [],
    patch: {
      modelId: 'model-subagent-test',
      abortSignal: new AbortController().signal,
      parentToolCallId: 'call_subagent',
      createSubRunTracePublisher: () => ({ publish: vi.fn() }),
      registeredChildRunInvoker: { invoke: invokeMock },
      ...patch,
    },
  });
}

function successfulToolOutput(
  id: string,
  toolName: string,
  data: Record<string, unknown>,
  metadata?: SerializableJsonRecord
): RuntimeEvent {
  return createToolOutputEvent(
    id,
    'conv_test',
    'turn_test',
    toolName,
    `call_${id}`,
    { status: 'success', observation: '完成', data },
    metadata ? { metadata } : {}
  );
}

describe('SubagentTool contract', () => {
  beforeEach(() => {
    ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
    setPluginRuntimeStateForTests({
      installedPluginIds: ['platform'],
      enabledPluginIds: ['platform'],
    });
    invokeMock.mockReset();
  });

  afterEach(() => {
    clearUserAgentDefinitionSourceForTest();
    clearPluginRuntimeStateForTests();
  });

  it('从启用插件 registry 动态生成 subagent_type，且 live 名称只有 subagent', () => {
    const pluginId = `subagent-contract-${crypto.randomUUID()}`;
    const contribution: PluginBackendContribution = {
      meta: {
        id: pluginId,
        name: 'Subagent Contract Test Plugin',
        version: '1.0.0',
        description: '验证动态 subagent type 聚合',
        developer: 'Linnya Test',
        builtin: false,
      },
      subagentTypes: [
        {
          type: 'test_plugin_editor',
          promptKey: 'test_plugin_editor',
          description: '测试插件贡献的编辑角色。',
        },
      ],
    };
    backendPluginRegistry.register(contribution);
    setPluginRuntimeStateForTests({
      installedPluginIds: ['platform', pluginId],
      enabledPluginIds: ['platform', pluginId],
    });
    const tool = new SubagentTool();
    const subagentType = tool.getParametersForContext().properties?.subagent_type;

    expect(tool.name).toBe('subagent');
    expect(subagentType?.enum).toEqual(
      expect.arrayContaining(['general', 'document_editor', 'test_plugin_editor'])
    );
    expect(subagentType?.enum).not.toContain('deep_research_scout');
    expect(subagentType?.enum).not.toContain('deep_research_reasoner_1');
    expect(subagentType?.enum).not.toContain('deep_research_challenger');
    expect(subagentType?.enum).not.toContain('deep_research_reasoner_2');
    expect(tool.getDescriptionForContext()).not.toContain('deep_research');
    expect(subagentType?.enum).not.toContain('slides_editor');
    expect(subagentType?.enum).not.toContain('researcher');
    expect(subagentType?.enum).not.toContain('sheet_editor');
    expect(tool.description).toContain('prompt is the sole task-semantic handoff');
    expect(tool.getParametersForContext().properties.prompt?.description).toContain(
      '项目、当前文档与文件清单由系统自动注入'
    );
  });

  it('返回严格 canonical 结果，并发布新的 subrun source 与 metadata', async () => {
    invokeMock.mockResolvedValue({
      subrunId: 'subrun_completed',
      success: true,
      finalAnswer: 'child summary',
      events: [],
      stepCount: 2,
    });

    const tool = new SubagentTool();
    const output = await tool.run({ description: '研究', prompt: '执行子任务' }, makeContext());
    const parsed = SubagentResultSchema.parse(JSON.parse(output));

    expect(parsed.data).toEqual({
      description: '研究',
      subagent_type: 'general',
      model_id: 'model-subagent-test',
      subrun_ids: ['subrun_completed'],
      status: 'completed',
      final_answer: 'child summary',
      artifacts: [],
    });
    expect(parsed.observation).toContain('final_answer=\nchild summary');
    expect(parsed.data).not.toHaveProperty('uris');
    expect(parsed.data).not.toHaveProperty('max_steps');
    expect(parsed.data).not.toHaveProperty('success');
    expect(parsed.data).not.toHaveProperty('cancelled');
    expect(tool.getExecutionSummary(output)).toBe('研究：完成。');

    expect(invokeMock).toHaveBeenCalledOnce();
    expect(invokeMock.mock.calls[0]?.[0]).toMatchObject({
      userMessage: '研究\n\n执行子任务',
      tracePolicy: {
        source: 'tool:subagent:general',
        metadata: {
          subagent_description: '研究',
          subagent_type: 'general',
        },
      },
    });
  });

  it('只接纳 Workspace 写入和 ToolOutputStore blob，拒绝其它 Resource URI', async () => {
    invokeMock.mockResolvedValue({
      subrunId: 'subrun_artifacts',
      success: true,
      finalAnswer: '',
      stepCount: 4,
      events: [
        // 退役工具的历史子运行事件也不能被重新解释成 canonical artifact。
        successfulToolOutput('shared', 'sharedmemory_write', {
          uri: 'shared_memory://docs/notes.md',
        }),
        successfulToolOutput('evidence', 'assemble_evidence', {
          uri: 'evidence://bundles/bundle_1',
        }),
        successfulToolOutput('workspace', 'write_file', {
          inode: 'workspace:doc_123',
          path: '/Report.md',
        }),
        successfulToolOutput(
          'blob',
          'shell',
          {},
          {
            observationTruncation: {
              blobId: 'abcdef1234567890',
              originalChars: 30_000,
              previewChars: 18_000,
            },
          }
        ),
      ],
    });

    const output = await new SubagentTool().run(
      { description: '写报告', prompt: '执行子任务' },
      makeContext()
    );
    const parsed = SubagentResultSchema.parse(JSON.parse(output));

    expect(parsed.data.status).toBe('partial');
    expect(parsed.data.artifacts).toEqual([
      'workspace:doc_123',
      'tool_output://blobs/abcdef1234567890',
    ]);
    expect(parsed.observation).not.toContain('shared_memory://');
    expect(parsed.observation).not.toContain('evidence://');
  });

  it('保留既有 partial、failed 与 cancelled 终态分类', async () => {
    invokeMock
      .mockResolvedValueOnce({
        subrunId: 'subrun_partial',
        success: false,
        finalAnswer: '尚未完全验证',
        error: 'max steps exceeded',
        events: [],
        stepCount: 60,
      })
      .mockResolvedValueOnce({
        subrunId: 'subrun_failed',
        success: false,
        finalAnswer: '',
        error: 'child failed',
        events: [],
        stepCount: 1,
      })
      .mockResolvedValueOnce({
        subrunId: 'subrun_cancelled',
        success: false,
        cancelled: true,
        finalAnswer: '',
        error: 'user cancelled',
        events: [],
        stepCount: 1,
      });

    const tool = new SubagentTool();
    const partial = SubagentResultSchema.parse(
      JSON.parse(await tool.run({ description: '部分任务', prompt: '执行' }, makeContext()))
    );
    const failed = SubagentResultSchema.parse(
      JSON.parse(await tool.run({ description: '失败任务', prompt: '执行' }, makeContext()))
    );
    const cancelled = SubagentResultSchema.parse(
      JSON.parse(await tool.run({ description: '取消任务', prompt: '执行' }, makeContext()))
    );

    expect(partial.data.status).toBe('partial');
    expect(failed.data.status).toBe('failed');
    expect(cancelled.data.status).toBe('cancelled');
    expect(tool.getExecutionSummary(JSON.stringify(cancelled))).toBe('取消任务：已取消。');
  });

  it('显式传入已隔离的 beta subagent_type 时在 child 启动前失败', async () => {
    await expect(
      new SubagentTool().run(
        {
          description: '研究任务',
          prompt: '执行任务',
          subagent_type: 'deep_research_scout',
        },
        makeContext()
      )
    ).rejects.toThrow('subagent: unknown subagent_type "deep_research_scout"; available types:');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('名单为空时工具说明和参数保持原样，不出现 agent_name', () => {
    const tool = new SubagentTool();
    expect(tool.getDescriptionForContext()).toBe(tool.description);
    expect(tool.getDescriptionForContext({ callableAgents: [] })).toBe(tool.description);
    expect(tool.getParametersForContext()).toEqual(tool.parameters);
    expect(tool.getParametersForContext({ callableAgents: [] })).toEqual(tool.parameters);
    expect(tool.description).not.toContain('agent_name');
    expect(tool.parameters.properties).not.toHaveProperty('agent_name');
  });

  it('有帮忙名单时在类型列表后追加 Agent 说明并收窄 agent_name 取值', async () => {
    const callableAgents = [{
      agentId: 'helper-1',
      name: 'Researcher',
      description: 'Reads papers and summarizes them.',
      promptKey: 'custom:helper-1@2/helper',
    }];
    const tool = new SubagentTool();
    const description = tool.getDescriptionForContext({ callableAgents });
    expect(description).toContain(
      '\n\nAgents the user created. To call one, set agent_name instead of subagent_type. Each follows its own instructions and skills:\n' +
      '- **Researcher**: Reads papers and summarizes them.\n\nImportant:'
    );
    expect(tool.getParametersForContext({ callableAgents }).properties?.agent_name).toMatchObject({
      type: 'string',
      enum: ['Researcher'],
    });
  });

  it('agent_name 与 subagent_type 二选一，名单外名字报错且不启动 child', async () => {
    const context = makeContext({
      callableAgents: [{
        agentId: 'helper-1',
        name: 'Researcher',
        description: 'Reads papers',
        promptKey: 'custom:helper-1@2/helper',
      }],
    });
    const tool = new SubagentTool();
    await expect(tool.run(
      { description: '任务', prompt: '执行', agent_name: 'Researcher', subagent_type: 'general' },
      context
    )).rejects.toThrow('agent_name 与 subagent_type 只能提供一个');
    await expect(tool.run(
      { description: '任务', prompt: '执行', agent_name: 'Missing' },
      context
    )).rejects.toThrow('subagent: unknown agent_name "Missing"; available agents: Researcher');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('用冻结名单里的 agent_name 找自定义 Agent 帮忙，返回 custom_agent 与 Agent 身份', async () => {
    registerUserAgentDefinitionSource({
      findCurrentById: () => undefined,
      findByPromptKey: promptKey => promptKey === 'custom:helper-1@2/helper'
        ? {
            id: 'custom:helper-1',
            promptKey,
            defaultMode: 'agent',
            description: 'Helper',
            config: { modelPolicy: { kind: 'inherit_parent' } },
          }
        : undefined,
      listCurrent: () => [],
      listCallableAgents: () => [],
    });
    invokeMock.mockResolvedValue({
      subrunId: 'subrun_custom',
      success: true,
      finalAnswer: 'Researched result',
      events: [],
      stepCount: 2,
    });
    const context = makeContext({
      callableAgents: [{
        agentId: 'helper-1',
        name: 'Researcher',
        description: 'Reads papers',
        promptKey: 'custom:helper-1@2/helper',
      }],
    });
    const tool = new SubagentTool();
    const output = await tool.run(
      { description: '研究', prompt: '读材料', agent_name: 'Researcher' },
      context
    );
    const parsed = SubagentResultSchema.parse(JSON.parse(output));
    expect(parsed.data).toMatchObject({
      description: '研究',
      subagent_type: 'custom_agent',
      agent: { id: 'custom:helper-1', name: 'Researcher' },
      model_id: 'model-subagent-test',
      final_answer: 'Researched result',
    });
    expect(parsed.observation).toContain('agent=Researcher');
    expect(invokeMock).toHaveBeenCalledOnce();
    expect(invokeMock.mock.calls[0]?.[0]).toMatchObject({
      promptKey: 'custom:helper-1@2/helper',
      delegation: { type: 'custom_agent', description: '研究', prompt: '读材料' },
      executionPolicy: { modelId: 'model-subagent-test' },
      tracePolicy: {
        source: 'tool:subagent:custom_agent',
        metadata: { subagent_description: '研究', subagent_type: 'custom_agent' },
      },
    });
  });
});
