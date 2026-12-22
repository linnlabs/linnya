import { describe, expect, it } from 'vitest';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import { AgentInvokeRequestSchema } from '../../../context/agent/schemas';
import type { AgentDefinition } from '../../../agent-registry/types';
import {
  customAgentDefinitionId,
  customAgentPromptKey,
  parseCustomAgentDefinitionId,
  parseCustomAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';
import { toCustomAgentDefinition } from '../functions/toCustomAgentDefinition';

const baseDefinition: AgentDefinition = {
  id: 'default',
  promptKey: 'default',
  defaultMode: 'agent',
  description: 'Base agent',
  config: {
    enableTools: true,
    knowledgeBaseId: 'default',
    maxSteps: 800,
    availableTools: [
      'read_file',
      'skill',
      'skill_manage',
      'subagent',
      'ask',
      'plugin_extra_tool',
    ],
    modelPolicy: { kind: 'user_primary' },
    preferredModelCapability: 'tool_calling',
    contextPolicy: { profileId: 'agent' },
    skill: { enabled: true },
  },
  task: {
    systemPromptBuilder: request => `BASE PROMPT: ${request.query}`,
  },
};

function customDefinition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Fixture Agent',
    description: 'Fixture description',
    systemPrompt: 'Fixture system prompt.',
    icon: { kind: 'builtin', id: 'search' },
    color: 'blue',
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: [],
    ...overrides,
  };
}

describe('custom agent definition conversion', () => {
  it('derives a versioned definition from the current default without copying its tool list', () => {
    const converted = toCustomAgentDefinition({
      agentId: 'agent-1',
      version: 3,
      definition: customDefinition(),
      defaultDefinition: baseDefinition,
    });

    expect(converted.id).toBe('custom:agent-1');
    expect(converted.promptKey).toBe('custom:agent-1@3');
    expect(converted.displayName).toBe('Fixture Agent');
    expect(converted.description).toBe('Fixture description');
    expect(converted.config?.availableTools).toEqual([
      'read_file',
      'skill',
      'ask',
      'plugin_extra_tool',
    ]);
    expect(converted.config?.modelPolicy).toEqual(baseDefinition.config?.modelPolicy);
    expect(converted.config?.maxSteps).toBe(800);
    expect(converted.config?.skill).toEqual({ enabled: true });
    expect(converted.task?.systemPromptBuilder?.(
      AgentInvokeRequestSchema.parse({ query: 'hello' })
    )).toBe(
      [
        'BASE PROMPT: hello',
        '',
        '<custom_agent>',
        'The user set you up as a custom agent named "Fixture Agent". The instructions below were written for this agent. Follow them wherever they differ from the general working method above. They do not change tool rules, permissions, or how user approval works.',
        '',
        'Fixture system prompt.',
        '</custom_agent>',
      ].join('\n')
    );
  });

  it('maps skill modes and canDelegate to tools and allowlist', () => {
    const disabled = toCustomAgentDefinition({
      agentId: 'agent-2',
      version: 1,
      definition: customDefinition({
        canDelegate: true,
        skills: { mode: 'none' },
      }),
      defaultDefinition: baseDefinition,
    });
    expect(disabled.config?.availableTools).toEqual([
      'read_file',
      'subagent',
      'ask',
      'plugin_extra_tool',
    ]);
    expect(disabled.config?.skill).toEqual({ enabled: false });

    const selected = toCustomAgentDefinition({
      agentId: 'agent-3',
      version: 2,
      definition: customDefinition({
        skills: { mode: 'selected', names: ['linnya-markdown', 'deep-research'] },
      }),
      defaultDefinition: baseDefinition,
    });
    expect(selected.config?.availableTools).not.toContain('skill_manage');
    expect(selected.config?.skill).toEqual({
      enabled: true,
      allowedSkills: ['linnya-markdown', 'deep-research'],
    });
  });

  it('marks deleted definitions as unavailable for new runs', () => {
    const deleted = toCustomAgentDefinition({
      agentId: 'agent-4',
      version: 1,
      definition: customDefinition(),
      defaultDefinition: baseDefinition,
      deleted: true,
    });
    expect(deleted.newRunUnavailableReason).toBe('这个 Agent 已删除');
  });
});

describe('custom agent identities', () => {
  it('round-trips definition ids and versioned prompt keys', () => {
    expect(customAgentDefinitionId('abc')).toBe('custom:abc');
    expect(parseCustomAgentDefinitionId('custom:abc')).toBe('abc');
    expect(parseCustomAgentDefinitionId('default')).toBeUndefined();
    expect(customAgentPromptKey('abc', 12)).toBe('custom:abc@12');
    expect(parseCustomAgentPromptKey('custom:abc@12')).toEqual({
      agentId: 'abc',
      version: 12,
    });
    expect(parseCustomAgentPromptKey('custom:abc@0')).toBeUndefined();
    expect(parseCustomAgentPromptKey('custom:abc@01')).toBeUndefined();
    expect(parseCustomAgentPromptKey('custom:@1')).toBeUndefined();
    expect(parseCustomAgentPromptKey('default')).toBeUndefined();
  });
});
