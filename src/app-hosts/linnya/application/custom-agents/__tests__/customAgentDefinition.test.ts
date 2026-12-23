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
    icon: { kind: 'builtin', id: 'briefcase' },
    color: { background: 'blue', tone: 'soft', glyph: null },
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
      role: 'conversation',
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
      'subagent',
      'ask',
      'plugin_extra_tool',
    ]);
    expect(converted.config?.subagentOnlyWhenMentioned).toBe(true);
    expect(converted.config?.modelPolicy).toEqual(baseDefinition.config?.modelPolicy);
    expect(converted.config?.maxSteps).toBe(800);
    expect(converted.config?.skill).toEqual({ enabled: true });
    const prompt = converted.task?.systemPromptBuilder?.(
      AgentInvokeRequestSchema.parse({ query: 'hello' })
    ) ?? '';
    // 用户写的提示词排在底子之后，并带上名字；说明句的措辞不锁。
    expect(prompt.startsWith('BASE PROMPT: hello\n\n<custom_agent>\n')).toBe(true);
    expect(prompt).toContain('"Fixture Agent"');
    expect(prompt.endsWith('\n\nFixture system prompt.\n</custom_agent>')).toBe(true);
  });

  it('maps skill modes and canDelegate to tools and allowlist', () => {
    const disabled = toCustomAgentDefinition({
      agentId: 'agent-2',
      version: 1,
      role: 'conversation',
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
    expect(disabled.config?.subagentOnlyWhenMentioned).toBeUndefined();
    expect(disabled.config?.skill).toEqual({ enabled: false });

    const selected = toCustomAgentDefinition({
      agentId: 'agent-3',
      version: 2,
      role: 'conversation',
      definition: customDefinition({
        skills: { mode: 'selected', names: ['linnya-markdown', 'deep-research'] },
      }),
      defaultDefinition: baseDefinition,
    });
    expect(selected.config?.availableTools).not.toContain('skill_manage');
    expect(selected.config?.availableTools).toContain('subagent');
    expect(selected.config?.skill).toEqual({
      enabled: true,
      allowedSkills: ['linnya-markdown', 'deep-research'],
    });
  });

  it('marks deleted definitions as unavailable for new runs', () => {
    const deleted = toCustomAgentDefinition({
      agentId: 'agent-4',
      version: 1,
      role: 'conversation',
      definition: customDefinition(),
      defaultDefinition: baseDefinition,
      deleted: true,
    });
    expect(deleted.newRunUnavailableReason).toBe('这个 Agent 已删除');
  });

  it('helper 以通用子 Agent 为底，沿用 inherit_parent 且 canDelegate 不起作用', () => {
    const helperBase: AgentDefinition = {
      ...baseDefinition,
      id: 'subagent_general',
      promptKey: 'subagent_general',
      config: {
        ...baseDefinition.config,
        availableTools: ['tool_output_read', 'read_file', 'write_file', 'skill', 'shell'],
        modelPolicy: { kind: 'inherit_parent' },
        maxSteps: 60,
      },
      task: {
        systemPromptBuilder: () => 'GENERAL PROMPT',
      },
    };
    const helper = toCustomAgentDefinition({
      agentId: 'agent-helper',
      version: 2,
      role: 'helper',
      definition: customDefinition({
        canDelegate: true,
        skills: { mode: 'selected', names: ['linnya-markdown'] },
      }),
      defaultDefinition: helperBase,
    });

    expect(helper.id).toBe('custom:agent-helper');
    expect(helper.promptKey).toBe('custom:agent-helper@2/helper');
    expect(helper.displayName).toBe('Fixture Agent');
    expect(helper.config?.availableTools).toEqual([
      'tool_output_read',
      'read_file',
      'write_file',
      'skill',
      'shell',
      'generate_image',
    ]);
    expect(helper.config?.availableTools).not.toContain('subagent');
    expect(helper.config?.modelPolicy).toEqual({ kind: 'inherit_parent' });
    expect(helper.config?.maxSteps).toBe(60);
    expect(helper.config?.skill).toEqual({ enabled: true, allowedSkills: ['linnya-markdown'] });
    expect(helper.task?.systemPromptBuilder?.(AgentInvokeRequestSchema.parse({ query: 'x' })))
      .toContain('GENERAL PROMPT');
  });
});

describe('custom agent identities', () => {
  it('round-trips definition ids and versioned prompt keys', () => {
    expect(customAgentDefinitionId('abc')).toBe('custom:abc');
    expect(parseCustomAgentDefinitionId('custom:abc')).toBe('abc');
    expect(parseCustomAgentDefinitionId('default')).toBeUndefined();
    expect(customAgentPromptKey('abc', 12)).toBe('custom:abc@12');
    expect(customAgentPromptKey('abc', 12, 'helper')).toBe('custom:abc@12/helper');
    expect(customAgentPromptKey('abc', 12, 'scheduled')).toBe('custom:abc@12/scheduled');
    expect(parseCustomAgentPromptKey('custom:abc@12')).toEqual({
      agentId: 'abc',
      version: 12,
      role: 'conversation',
    });
    expect(parseCustomAgentPromptKey('custom:abc@12/helper')).toEqual({
      agentId: 'abc',
      version: 12,
      role: 'helper',
    });
    expect(parseCustomAgentPromptKey('custom:abc@12/scheduled')).toEqual({
      agentId: 'abc',
      version: 12,
      role: 'scheduled',
    });
    expect(parseCustomAgentPromptKey('custom:abc@12/other')).toBeUndefined();
    expect(parseCustomAgentPromptKey('custom:abc@0')).toBeUndefined();
    expect(parseCustomAgentPromptKey('custom:abc@01')).toBeUndefined();
    expect(parseCustomAgentPromptKey('custom:@1')).toBeUndefined();
    expect(parseCustomAgentPromptKey('default')).toBeUndefined();
  });
});
