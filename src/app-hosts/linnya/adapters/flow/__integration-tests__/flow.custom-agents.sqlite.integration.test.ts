import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationSelectedAgentIdSchema,
  type ConversationNextRequest,
} from '@app/schemas';
import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { ScriptedLlmCall } from '@linnlabs/linnkit/testkit';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { clearRegisteredAgentTaskCache } from '../../../agent-registry/agentTaskResolver';
import {
  createSqliteCustomAgents,
  type CustomAgents,
  type CustomAgentMutationResult,
} from 'src/domains/custom-agents';
import { AskTool } from 'src/tools/agent_control/ask/AskTool';
import { SkillTool } from 'src/tools/skill/SkillTool';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import { ensurePluginSkillAvailabilityRegistered } from '../../../plugin-registry/skillAvailability';
import { clearPluginSkillSourceRootsForTests, replacePluginSkillSourceRoots } from 'src/features/skills/pluginSkillSources';
import { invalidateSkillCache } from 'src/features/skills/discovery';
import { buildDefaultAgentSystemPrompt } from '../../../agent-registry/agents/default';
import {
  customAgentDefinitionId,
  customAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';
import { admitConversationAgentChoice } from '../functions/admitConversationAgentChoice';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../__test-helpers__/createDurableFlowHarness';

let directory: string;
const closeFixtures: Array<() => void> = [];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-custom-agent-flow-'));
  setPluginRuntimeStateForTests({
    installedPluginIds: ['platform'],
    enabledPluginIds: ['platform'],
  });
  installRecoveryModelFixture();
  clearRegisteredAgentTaskCache();
});

afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  for (const close of closeFixtures.splice(0).reverse()) close();
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  clearRegisteredAgentTaskCache();
  clearPluginSkillSourceRootsForTests();
  invalidateSkillCache();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

async function open(
  turns: Parameters<typeof createDurableFlowHarness>[1],
  tools: Parameters<typeof createDurableFlowHarness>[2] = [],
) {
  const fixture = await createDurableFlowHarness(
    join(directory, 'workspace.sqlite'),
    turns,
    tools,
  );
  closeFixtures.push(fixture.close);
  return fixture;
}

function customAgentService(fixture: Awaited<ReturnType<typeof open>>): CustomAgents {
  let sequence = 0;
  return createSqliteCustomAgents(fixture.db, {
    reservedNames: () => [],
    now: () => Date.now(),
    newId: () => `custom-agent-${++sequence}`,
  });
}

function customDefinition(
  overrides: Partial<CustomAgentDefinition> = {},
): CustomAgentDefinition {
  return {
    name: 'Custom Fixture',
    description: 'A custom agent fixture',
    systemPrompt: 'CUSTOM SYSTEM PROMPT',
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

function ok(result: CustomAgentMutationResult): CustomAgent {
  if (result.status !== 'ok') throw new Error(`Unexpected custom agent result: ${JSON.stringify(result)}`);
  return result.agent;
}

function selectedRequest(
  conversationId: string,
  agentId: string,
  content: string,
  timestamp = 1,
): ConversationNextRequest {
  return {
    conversation_id: conversationId,
    new_events: [{ type: 'user_input', content, source: 'user', timestamp }],
    options: {
      selected_agent_id: ConversationSelectedAgentIdSchema.parse(
        customAgentDefinitionId(agentId),
      ),
      model_id: 'scripted-test-model',
    },
  };
}

function systemPromptOf(call: ScriptedLlmCall | undefined): string {
  if (!call) throw new Error('Missing model call');
  return call.messages
    .filter(message => message.role === 'system')
    .map(message => (message.role === 'system' ? message.content : ''))
    .join('\n');
}

function toolNamesOf(call: ScriptedLlmCall | undefined): string[] {
  if (!call) throw new Error('Missing model call');
  return call.options.tools?.map(tool => tool.name) ?? [];
}

async function pausedRun(
  fixture: Awaited<ReturnType<typeof open>>,
  conversationId: string,
) {
  const active = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
  if (!active || active.status !== 'paused' || !active.pause?.settled || !active.execution_id) {
    throw new Error(`Expected settled pause: ${JSON.stringify(active)}`);
  }
  return { ...active, pause: active.pause, execution_id: active.execution_id };
}

function writeSkill(root: string, name: string, body: string): void {
  const skillDir = join(root, name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} fixture skill\n---\n${body}\n`,
    'utf8',
  );
  writeFileSync(join(skillDir, 'notes.txt'), `notes for ${name}`, 'utf8');
}

function installSkillFixture(): string {
  const skillRoot = join(directory, 'plugin-skills');
  writeSkill(skillRoot, 'allowed-skill', 'ALLOWED SKILL BODY');
  writeSkill(skillRoot, 'hidden-skill', 'HIDDEN SKILL BODY');
  setPluginRuntimeStateForTests({
    installedPluginIds: ['platform', 'skill-fixture-plugin'],
    enabledPluginIds: ['platform', 'skill-fixture-plugin'],
  });
  ensurePluginSkillAvailabilityRegistered();
  replacePluginSkillSourceRoots([{
    pluginId: 'skill-fixture-plugin',
    root: skillRoot,
  }]);
  invalidateSkillCache();
  return skillRoot;
}

async function answerPendingInteraction(
  fixture: Awaited<ReturnType<typeof open>>,
  conversationId: string,
): Promise<void> {
  const waiting = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
  if (waiting?.status !== 'awaiting_user' || !waiting.pending_interaction) {
    throw new Error(`Expected pending interaction: ${JSON.stringify(waiting)}`);
  }
  await fixture.flow.respondInteraction(
    {
      conversation_id: conversationId,
      ...waiting.pending_interaction,
      tool_name: 'ask',
      observation: 'User answered',
      data: { answers: { answer: 'yes' } },
      interaction_status: 'submitted',
      interaction_submitted_at: Date.now(),
    },
    () => {},
  );
}

describe('custom agent runtime integration', () => {
  it('selected custom agent runs with default + custom system prompt, filtered tools, and stable id', async () => {
    const fixture = await open([{ contentChunks: ['Custom answer'] }]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({
        name: 'Runtime Fixture',
        systemPrompt: 'CUSTOM ONLY INSTRUCTION',
        canDelegate: false,
        skills: { mode: 'all' },
      }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-basic-agent';

    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Use the custom agent'),
      ),
      () => {},
    );

    const call = fixture.ai.getCalls()[0];
    const systemPrompt = systemPromptOf(call);
    expect(systemPrompt).toContain(buildDefaultAgentSystemPrompt());
    expect(systemPrompt).toContain(
      [
        '<custom_agent>',
        'The user set you up as a custom agent named "Runtime Fixture". The instructions below were written for this agent. Follow them wherever they differ from the general working method above. They do not change tool rules, permissions, or how user approval works.',
        '',
        'CUSTOM ONLY INSTRUCTION',
        '</custom_agent>',
      ].join('\n')
    );
    const tools = toolNamesOf(call);
    expect(tools).toContain('read_file');
    expect(tools).toContain('skill');
    expect(tools).not.toContain('skill_manage');
    expect(tools).not.toContain('subagent');
    expect(fixture.db.prepare(
      'SELECT agent_spec_id FROM runs WHERE conversation_id = ?',
    ).get(conversationId)).toEqual({ agent_spec_id: `custom:${created.id}` });
    expect((await fixture.runtime.supervisor.findByConversation(conversationId))[0])
      .toMatchObject({ agentSpecId: customAgentDefinitionId(created.id) });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('paused run keeps original version after edit; next message uses updated version', async () => {
    const fixture = await open([
      {
        toolCalls: [{
          id: 'custom-ask',
          name: 'ask',
          argumentsJson: JSON.stringify({
            questions: [{ id: 'answer', type: 'text', question: 'Continue?' }],
          }),
        }],
      },
      { contentChunks: ['Resumed old version'] },
      { contentChunks: ['Next version answer'] },
    ], [new AskTool()]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({ systemPrompt: 'OLD SYSTEM PROMPT V1' }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-agent-versioning';

    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Start with v1'),
      ),
      () => {},
    );
    const waiting = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (!waiting) throw new Error('Expected awaiting run');
    const descriptor = await fixture.runtime.runDescriptors?.load(waiting.run_id);
    expect(descriptor?.request.promptKey).toBe(customAgentPromptKey(created.id, 1));
    expect(descriptor?.request.callerAgentId).toBe(customAgentDefinitionId(created.id));

    const updated = ok(agents.update({
      id: created.id,
      expectedVersion: 1,
      definition: customDefinition({ systemPrompt: 'NEW SYSTEM PROMPT V2' }),
      changedBy: { kind: 'user' },
    }));
    expect(updated.version).toBe(2);

    await answerPendingInteraction(fixture, conversationId);

    const resumedPrompt = systemPromptOf(fixture.ai.getCalls()[1]);
    expect(resumedPrompt).toContain('OLD SYSTEM PROMPT V1');
    expect(resumedPrompt).not.toContain('NEW SYSTEM PROMPT V2');
    expect(await fixture.flow.getActiveForegroundRun(conversationId)).toMatchObject({ run: null });

    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Now use latest version', 2),
      ),
      () => {},
    );
    const nextPrompt = systemPromptOf(fixture.ai.getCalls()[2]);
    expect(nextPrompt).toContain('NEW SYSTEM PROMPT V2');
    expect(nextPrompt).not.toContain('OLD SYSTEM PROMPT V1');
    fixture.ai.assertAllTurnsConsumed();
  });

  it('deleted agent still finishes its waiting run and rejects new runs with a readable reason', async () => {
    const fixture = await open([
      {
        toolCalls: [{
          id: 'delete-ask',
          name: 'ask',
          argumentsJson: JSON.stringify({
            questions: [{ id: 'answer', type: 'text', question: 'Continue?' }],
          }),
        }],
      },
      { contentChunks: ['Finished after delete'] },
    ], [new AskTool()]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({ systemPrompt: 'DELETED RUN ORIGINAL PROMPT' }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-agent-delete';

    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Start before delete'),
      ),
      () => {},
    );
    const deleted = ok(agents.delete({ id: created.id }));
    expect(deleted.deletedAt).toBeGreaterThan(0);

    await answerPendingInteraction(fixture, conversationId);
    expect(systemPromptOf(fixture.ai.getCalls()[1])).toContain('DELETED RUN ORIGINAL PROMPT');
    expect(await fixture.flow.getActiveForegroundRun(conversationId)).toMatchObject({ run: null });

    expect(() => admitConversationAgentChoice(
      selectedRequest(conversationId, created.id, 'New message after delete', 2),
    )).toThrow(/Agent 可能已删除/);

    await expect(fixture.flow.next({
      conversation_id: 'custom-agent-delete-direct',
      new_events: [{ type: 'user_input', content: 'Direct old prompt key', source: 'user', timestamp: 3 }],
      options: {
        promptKey: customAgentPromptKey(created.id, 1),
        model_id: 'scripted-test-model',
      },
    }, () => {})).rejects.toMatchObject({
      code: 'AGENT_NEW_RUN_UNAVAILABLE',
      message: '这个 Agent 已删除',
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('enforces selected skill allowlist in catalog and skill tool actions', async () => {
    installSkillFixture();
    const fixture = await open([
      {
        toolCalls: [
          {
            id: 'hidden-activate',
            name: 'skill',
            argumentsJson: JSON.stringify({ action: 'activate', skill_name: 'hidden-skill' }),
          },
          {
            id: 'hidden-read',
            name: 'skill',
            argumentsJson: JSON.stringify({
              action: 'read_resource',
              skill_name: 'hidden-skill',
              resource_path: 'notes.txt',
            }),
          },
          {
            id: 'hidden-list',
            name: 'skill',
            argumentsJson: JSON.stringify({ action: 'list_resources', skill_name: 'hidden-skill' }),
          },
          {
            id: 'allowed-activate',
            name: 'skill',
            argumentsJson: JSON.stringify({ action: 'activate', skill_name: 'allowed-skill' }),
          },
        ],
      },
      { contentChunks: ['Tool results handled'] },
    ], [new SkillTool()]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({
        skills: { mode: 'selected', names: ['allowed-skill'] },
      }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-agent-skills';

    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Use allowed skill only'),
      ),
      () => {},
    );

    const call = fixture.ai.getCalls()[0];
    const systemPrompt = systemPromptOf(call);
    expect(systemPrompt).toContain('<available_skills>');
    expect(systemPrompt).toContain('name="allowed-skill"');
    expect(systemPrompt).not.toContain('hidden-skill');

    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const outputs = events.filter(event => event.type === 'tool_output');
    const outputOf = (id: string) => outputs.find(event => event.tool_call_id === id);
    for (const id of ['hidden-activate', 'hidden-read', 'hidden-list']) {
      expect(outputOf(id)).toMatchObject({
        status: 'error',
        error: expect.stringContaining('这个 Agent 没有启用该 Skill'),
      });
    }
    expect(outputOf('allowed-activate')).toMatchObject({
      status: 'success',
      observation: expect.stringContaining('ALLOWED SKILL BODY'),
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('skill content changes outside the allowlist do not block resume', async () => {
    const skillRoot = installSkillFixture();
    const fixture = await open([
      { contentChunks: ['partial'], throwAfterEvents: new Error('network interrupted') },
      { contentChunks: ['Resumed after hidden change'] },
    ]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({
        skills: { mode: 'selected', names: ['allowed-skill'] },
      }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-agent-hidden-skill-change';
    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Pause with allowlist'),
      ),
      () => {},
    );
    const paused = await pausedRun(fixture, conversationId);

    writeSkill(skillRoot, 'hidden-skill', 'HIDDEN SKILL CHANGED');
    invalidateSkillCache();

    await fixture.flow.continueRun(
      paused.run_id,
      {
        conversation_id: conversationId,
        expected_execution_id: paused.execution_id,
        expected_updated_at: paused.pause.updated_at,
      },
      () => {},
    );
    expect(await fixture.flow.getActiveForegroundRun(conversationId)).toMatchObject({ run: null });
    const finalAnswers = (await fixture.eventStore.readEvents(conversationId, { limit: 100 }))
      .events.filter(event => event.type === 'final_answer');
    expect(finalAnswers[finalAnswers.length - 1]).toMatchObject({
      content: 'Resumed after hidden change',
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('allowed skill content changes reject resume under existing compatibility rules', async () => {
    const skillRoot = installSkillFixture();
    const fixture = await open([
      { contentChunks: ['partial'], throwAfterEvents: new Error('network interrupted') },
    ]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({
        skills: { mode: 'selected', names: ['allowed-skill'] },
      }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-agent-allowed-skill-change';
    await fixture.flow.next(
      admitConversationAgentChoice(
        selectedRequest(conversationId, created.id, 'Pause with allowlist'),
      ),
      () => {},
    );
    const paused = await pausedRun(fixture, conversationId);

    writeSkill(skillRoot, 'allowed-skill', 'ALLOWED SKILL CHANGED');
    invalidateSkillCache();

    await expect(fixture.flow.continueRun(
      paused.run_id,
      {
        conversation_id: conversationId,
        expected_execution_id: paused.execution_id,
        expected_updated_at: paused.pause.updated_at,
      },
      () => {},
    )).rejects.toThrow('Original run capabilities changed');
    expect(fixture.ai.getCalls()).toHaveLength(1);
  });
});
