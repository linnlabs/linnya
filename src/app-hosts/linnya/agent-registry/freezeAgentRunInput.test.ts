import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptKeys } from '@app/schemas';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../plugin-registry/pluginRuntimeState';
import { AgentInvokeRequestSchema } from '../context/agent/schemas';
import * as agentDefinitions from './agentDefinitionResolver';
import { freezeAgentRunInput } from './freezeAgentRunInput';
import {
  clearUserAgentDefinitionSourceForTest,
  registerUserAgentDefinitionSource,
} from './userAgentDefinitionSource';

beforeEach(() =>
  setPluginRuntimeStateForTests({
    installedPluginIds: ['platform'],
    enabledPluginIds: ['platform'],
  })
);
afterEach(() => {
  vi.restoreAllMocks();
  clearUserAgentDefinitionSourceForTest();
  clearPluginRuntimeStateForTests();
});

describe('Agent delegation admission', () => {
  it('从注册定义冻结身份，忽略请求伪造', () => {
    const definition = agentDefinitions.findRegisteredAgentDefinitionByPromptKey(
      PromptKeys.DEFAULT
    );
    if (!definition) throw new Error('Default fixture Agent is unavailable');
    const lookup = vi.spyOn(agentDefinitions, 'findRegisteredAgentDefinitionByPromptKey');
    lookup.mockReturnValue({
      ...definition,
      id: 'registered-parent',
    });
    const request = {
      query: 'Delegate',
      promptKey: PromptKeys.DEFAULT,
      callerAgentId: 'forged-parent',
    };
    const admitted = AgentInvokeRequestSchema.parse(freezeAgentRunInput(request));
    expect(admitted.callerAgentId).toBe('registered-parent');
  });

  it('可用子代理且未限定类型时从来源冻结帮忙名单，忽略请求里的伪造名单', () => {
    const definition = agentDefinitions.findRegisteredAgentDefinitionByPromptKey(
      PromptKeys.DEFAULT
    );
    if (!definition) throw new Error('Default fixture Agent is unavailable');
    vi.spyOn(agentDefinitions, 'findRegisteredAgentDefinitionByPromptKey').mockReturnValue({
      ...definition,
      id: 'registered-parent',
      config: { ...definition.config, availableTools: ['subagent'], allowedSubagentTypes: undefined },
    });
    const listCallableAgents = vi.fn(() => [{
      agentId: 'helper-1',
      name: 'Helper',
      description: 'Helper description',
      promptKey: 'custom:helper-1@2/helper',
    }]);
    registerUserAgentDefinitionSource({
      findCurrentById: () => undefined,
      findByPromptKey: () => undefined,
      listCurrent: () => [],
      listCallableAgents,
    });
    const admitted = AgentInvokeRequestSchema.parse(freezeAgentRunInput({
      query: 'Delegate',
      promptKey: PromptKeys.DEFAULT,
      project_metadata: { id: 'project-1' },
      callableAgents: [{
        agentId: 'forged',
        name: 'Forged',
        description: 'Forged',
        promptKey: 'custom:forged@1/helper',
      }],
    }));
    expect(listCallableAgents).toHaveBeenCalledWith({
      projectId: 'project-1',
      excludeAgentId: 'registered-parent',
    });
    expect(admitted.callableAgents).toEqual([{
      agentId: 'helper-1',
      name: 'Helper',
      description: 'Helper description',
      promptKey: 'custom:helper-1@2/helper',
    }]);
  });

  it('定义没有 subagent 或限定了直接委派类型时不写名单', () => {
    const definition = agentDefinitions.findRegisteredAgentDefinitionByPromptKey(
      PromptKeys.DEFAULT
    );
    if (!definition) throw new Error('Default fixture Agent is unavailable');
    const lookup = vi.spyOn(agentDefinitions, 'findRegisteredAgentDefinitionByPromptKey');
    registerUserAgentDefinitionSource({
      findCurrentById: () => undefined,
      findByPromptKey: () => undefined,
      listCurrent: () => [],
      listCallableAgents: () => {
        throw new Error('ineligible definition must not list callable agents');
      },
    });
    lookup.mockReturnValue({
      ...definition,
      config: { ...definition.config, availableTools: ['read_file'] },
    });
    const withoutSubagent = AgentInvokeRequestSchema.parse(freezeAgentRunInput({
      query: 'No subagent',
      promptKey: PromptKeys.DEFAULT,
      callableAgents: [{
        agentId: 'forged',
        name: 'Forged',
        description: 'Forged',
        promptKey: 'custom:forged@1/helper',
      }],
    }));
    expect(withoutSubagent.callableAgents).toBeUndefined();

    lookup.mockReturnValue({
      ...definition,
      config: {
        ...definition.config,
        availableTools: ['subagent'],
        allowedSubagentTypes: ['document_editor'],
      },
    });
    const restricted = AgentInvokeRequestSchema.parse(freezeAgentRunInput({
      query: 'Restricted',
      promptKey: PromptKeys.DEFAULT,
      callableAgents: [{
        agentId: 'forged',
        name: 'Forged',
        description: 'Forged',
        promptKey: 'custom:forged@1/helper',
      }],
    }));
    expect(restricted.callableAgents).toBeUndefined();
  });
});
