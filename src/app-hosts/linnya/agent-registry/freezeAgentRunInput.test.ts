import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptKeys } from '@app/schemas';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../plugin-registry/pluginRuntimeState';
import { AgentInvokeRequestSchema } from '../context/agent/schemas';
import * as agentDefinitions from './agentDefinitionResolver';
import { freezeAgentRunInput } from './freezeAgentRunInput';
import type { AgentConfiguration } from './types';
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
      resolveMentionedAgents: () => [],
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
      resolveMentionedAgents: () => [],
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

  describe('用户点名', () => {
    const helper = (id: string) => ({
      agentId: id,
      name: id,
      description: `${id} description`,
      promptKey: `custom:${id}@1/helper`,
    });
    const freeze = (
      config: Partial<AgentConfiguration>,
      mentionedAgents: { agent_id: string; name: string }[],
    ) => {
      const definition = agentDefinitions.findRegisteredAgentDefinitionByPromptKey(PromptKeys.DEFAULT);
      if (!definition) throw new Error('Default fixture Agent is unavailable');
      vi.spyOn(agentDefinitions, 'findRegisteredAgentDefinitionByPromptKey').mockReturnValue({
        ...definition,
        config: { ...definition.config, availableTools: ['read_file', 'subagent'], ...config },
      });
      registerUserAgentDefinitionSource({
        findCurrentById: () => undefined,
        findByPromptKey: () => undefined,
        listCurrent: () => [],
        listCallableAgents: () => [helper('listed')],
        // 只有 custom:named 和 custom:listed 还在，其余视为已删除。
        resolveMentionedAgents: ({ agentIds }) => ['named', 'listed']
          .filter(id => agentIds.includes(`custom:${id}`))
          .map(helper),
      });
      return AgentInvokeRequestSchema.parse(freezeAgentRunInput({
        query: 'Mention',
        promptKey: PromptKeys.DEFAULT,
        availableTools: ['read_file', 'subagent'],
        mentionedAgents,
      }));
    };
    const namesOf = (request: ReturnType<typeof freeze>) => request.callableAgents?.map(agent => agent.name);

    it('加进原有名单，已经在名单里的不重复', () => {
      expect(namesOf(freeze({}, [
        { agent_id: 'custom:named', name: 'named' },
        { agent_id: 'custom:listed', name: 'listed' },
      ]))).toEqual(['listed', 'named']);
    });

    it('限定了直接委派类型的 Agent 只多出被点名的，类型限定不变', () => {
      const request = freeze(
        { allowedSubagentTypes: ['document_editor'] },
        [{ agent_id: 'custom:named', name: 'named' }],
      );
      expect(namesOf(request)).toEqual(['named']);
      expect(request.allowedSubagentTypes).toEqual(['document_editor']);
    });

    it('关了派活的 Agent 点名的都已删除时，不留一个没人可找的 subagent', () => {
      const request = freeze(
        { subagentOnlyWhenMentioned: true },
        [{ agent_id: 'custom:deleted', name: 'deleted' }],
      );
      expect(request.availableTools).toEqual(['read_file']);
      expect(request.callableAgents).toBeUndefined();
    });
  });
});
