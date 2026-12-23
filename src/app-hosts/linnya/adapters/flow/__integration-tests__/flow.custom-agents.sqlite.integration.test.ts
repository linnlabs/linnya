import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationSelectedAgentIdSchema,
  type ConversationNextRequest,
} from '@app/schemas';
import type {
  CommandPermissionLevel,
  ConversationCommandPermissionSelection,
} from '@app/schemas/commands';
import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { ScriptedLlmCall } from '@linnlabs/linnkit/testkit';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { clearRegisteredAgentTaskCache } from '../../../agent-registry/agentTaskResolver';
import {
  createSqliteCustomAgents,
  type CustomAgents,
  type CustomAgentMutationResult,
} from 'src/domains/custom-agents';
import {
  DEFAULT_COMMAND_PERMISSION_SETTINGS,
  serializeCommandPermissionSettings,
} from 'src/domains/commands/features/permission-settings';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { createProjectLifecycle } from 'src/domains/projects';
import { AskTool } from 'src/tools/agent_control/ask/AskTool';
import { SkillTool } from 'src/tools/skill/SkillTool';
import { BaseTool, type ToolContext, type ToolParameterSchema } from 'src/tools/types';
import { backendPluginRegistry } from '../../../plugin-registry/registry';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import { ensurePluginSkillAvailabilityRegistered } from '../../../plugin-registry/skillAvailability';
import { clearPluginSkillSourceRootsForTests, replacePluginSkillSourceRoots } from 'src/features/skills/pluginSkillSources';
import { invalidateSkillCache } from 'src/features/skills/discovery';
import { buildDefaultAgentSystemPrompt } from '../../../agent-registry/agents/default';
import { SUBAGENT_GENERAL_PROMPT } from '../../../agent-registry/agents/subagent_general/prompt';
import {
  customAgentDefinitionId,
  customAgentPromptKey,
} from '../../../agent-registry/userAgentIdentity';
import { admitConversationAgentChoice } from '../functions/admitConversationAgentChoice';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../__test-helpers__/createDurableFlowHarness';
import { readTail } from '../../persistence/event-store/ui-projection/sqliteUiMessagesReader';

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
  permissions?: {
    readonly globalLevel?: CommandPermissionLevel;
    readonly selection?: (conversationId: string) => ConversationCommandPermissionSelection;
  },
) {
  const fixture = await createDurableFlowHarness(
    join(directory, 'workspace.sqlite'),
    turns,
    tools,
    true,
    permissions && {
      commandPermissionSettings: {
        read: () => ({
          status: 'found',
          serialized: serializeCommandPermissionSettings({
            ...DEFAULT_COMMAND_PERMISSION_SETTINGS,
            permission_level: permissions.globalLevel ?? 'standard',
          }),
        }),
        write: () => ({ status: 'failed', message: 'Read-only test settings' }),
      },
      readConversationCommandPermission: conversationId =>
        permissions.selection?.(conversationId) ?? { permission_level: null, revision: 0 },
    },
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

function ok(result: CustomAgentMutationResult): CustomAgent {
  if (result.status !== 'ok') throw new Error(`Unexpected custom agent result: ${JSON.stringify(result)}`);
  return result.agent;
}

function selectedRequest(
  conversationId: string,
  agentId: string,
  content: string,
  timestamp = 1,
  modelId: string | null = 'scripted-test-model',
): ConversationNextRequest {
  return {
    conversation_id: conversationId,
    new_events: [{ type: 'user_input', content, source: 'user', timestamp }],
    options: {
      selected_agent_id: ConversationSelectedAgentIdSchema.parse(
        customAgentDefinitionId(agentId),
      ),
      ...(modelId === null ? {} : { model_id: modelId }),
    },
  };
}

class ShellPermissionProbe extends BaseTool {
  readonly name = 'shell';
  readonly description = 'Capture the shell tool permission context in integration tests.';
  readonly parameters: ToolParameterSchema = {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Command text.' },
    },
    required: ['command'],
    additionalProperties: false,
  };
  readonly observedPermissions: Array<ToolContext['commandRunPermission']> = [];

  async run(_args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const permission = context.commandRunPermission;
    this.observedPermissions.push(permission);
    return JSON.stringify({
      data: {},
      observation: permission?.status === 'available'
        ? `permission:${permission.snapshot.permission_level}`
        : 'permission:unavailable',
    });
  }
}

const FIXED_MODEL_ID = 'fixed-test-model';

function installFixedModelFixture(): void {
  const scripted = modelCatalog.getModel('scripted-test-model');
  if (!scripted) throw new Error('Missing scripted model fixture');
  const fixed: ModelConfig = {
    ...scripted,
    id: FIXED_MODEL_ID,
    model_name: FIXED_MODEL_ID,
    display_name: 'Fixed fixture',
  };
  vi.mocked(modelCatalog.getModel).mockImplementation(id =>
    id === FIXED_MODEL_ID ? fixed : id === 'scripted-test-model' ? scripted : undefined
  );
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


function subagentSchemaOf(call: ScriptedLlmCall | undefined) {
  if (!call) throw new Error('Missing model call');
  const schema = call.options.tools?.find(tool => tool.name === 'subagent');
  if (!schema) throw new Error('Missing subagent tool schema');
  return schema;
}

function systemPromptOfCall(call: ScriptedLlmCall | undefined): string {
  return systemPromptOf(call);
}

function lastUserContentOf(call: ScriptedLlmCall): string {
  const users = call.messages.filter(message => message.role === 'user');
  const last = users[users.length - 1];
  return typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
}

function lastMessageIsToolResult(call: ScriptedLlmCall): boolean {
  return call.messages[call.messages.length - 1]?.role === 'tool';
}

function isSubagentGeneralCall(call: ScriptedLlmCall): boolean {
  return systemPromptOfCall(call).includes(SUBAGENT_GENERAL_PROMPT.content);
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
    const section = systemPrompt.slice(systemPrompt.indexOf('<custom_agent>'), systemPrompt.indexOf('</custom_agent>'));
    expect(section).toContain('"Runtime Fixture"');
    expect(section).toContain('CUSTOM ONLY INSTRUCTION');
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

  it('权限上限只降不升：完全访问对话被 Agent 上限降为标准，只读对话保持只读', async () => {
    const shellProbe = new ShellPermissionProbe();
    const fixture = await open([
      { toolCalls: [{ id: 'shell-full', name: 'shell', argumentsJson: JSON.stringify({ command: 'true' }) }] },
      { toolCalls: [{ id: 'ask-cap', name: 'ask', argumentsJson: JSON.stringify({
        questions: [{ id: 'answer', type: 'text', question: 'Continue?' }],
      }) }] },
      { contentChunks: ['Full access capped answer'] },
      { toolCalls: [{ id: 'shell-read-only', name: 'shell', argumentsJson: JSON.stringify({ command: 'true' }) }] },
      { contentChunks: ['Read-only answer'] },
    ], [shellProbe, new AskTool()], {
      selection: conversationId => conversationId === 'custom-cap-full'
        ? { permission_level: 'full_access', revision: 1 }
        : { permission_level: 'read_only', revision: 1 },
    });
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({ permissionCap: 'standard' }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next(
      admitConversationAgentChoice(selectedRequest('custom-cap-full', created.id, 'Full conversation')),
      () => {},
    );
    const waiting = (await fixture.flow.getActiveForegroundRun('custom-cap-full')).run;
    if (!waiting) throw new Error('Expected awaiting run');
    const descriptor = await fixture.runtime.runDescriptors?.load(waiting.run_id);
    expect(descriptor?.commandPermission).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'standard', source: 'conversation_setting' },
    });
    expect(shellProbe.observedPermissions[0]).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'standard', source: 'conversation_setting' },
    });
    await answerPendingInteraction(fixture, 'custom-cap-full');

    await fixture.flow.next(
      admitConversationAgentChoice(selectedRequest('custom-cap-read-only', created.id, 'Read-only conversation', 2)),
      () => {},
    );
    expect(shellProbe.observedPermissions[1]).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'read_only', source: 'conversation_setting' },
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('停在提问处的运行修改上限后仍用原冻结档位，下一条消息才用新上限', async () => {
    const shellProbe = new ShellPermissionProbe();
    const fixture = await open([
      { toolCalls: [{ id: 'cap-ask', name: 'ask', argumentsJson: JSON.stringify({
        questions: [{ id: 'answer', type: 'text', question: 'Continue?' }],
      }) }] },
      { toolCalls: [{ id: 'resumed-shell', name: 'shell', argumentsJson: JSON.stringify({ command: 'true' }) }] },
      { contentChunks: ['Resumed under frozen cap'] },
      { toolCalls: [{ id: 'next-shell', name: 'shell', argumentsJson: JSON.stringify({ command: 'true' }) }] },
      { contentChunks: ['Next run follows conversation'] },
    ], [shellProbe, new AskTool()], {
      selection: () => ({ permission_level: 'full_access', revision: 1 }),
    });
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({ permissionCap: 'read_only' }),
      changedBy: { kind: 'user' },
    }));
    const conversationId = 'custom-cap-edit';

    await fixture.flow.next(
      admitConversationAgentChoice(selectedRequest(conversationId, created.id, 'Start read-only')),
      () => {},
    );
    const waiting = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (!waiting) throw new Error('Expected awaiting run');
    const descriptor = await fixture.runtime.runDescriptors?.load(waiting.run_id);
    expect(descriptor?.commandPermission).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'read_only', source: 'conversation_setting' },
    });

    ok(agents.update({
      id: created.id,
      expectedVersion: 1,
      definition: customDefinition({ permissionCap: 'inherit' }),
      changedBy: { kind: 'user' },
    }));

    await answerPendingInteraction(fixture, conversationId);
    expect(shellProbe.observedPermissions).toHaveLength(1);
    expect(shellProbe.observedPermissions[0]).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'read_only', source: 'conversation_setting' },
    });
    expect(await fixture.flow.getActiveForegroundRun(conversationId)).toMatchObject({ run: null });

    await fixture.flow.next(
      admitConversationAgentChoice(selectedRequest(conversationId, created.id, 'Next message', 2)),
      () => {},
    );
    expect(shellProbe.observedPermissions).toHaveLength(2);
    expect(shellProbe.observedPermissions[1]).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'full_access', source: 'conversation_setting' },
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('固定模型：未传模型用固定模型，显式传入优先，固定模型缺失时在写入用户消息前拒绝', async () => {
    installFixedModelFixture();
    const fixture = await open([
      { contentChunks: ['Fixed answer'] },
      { contentChunks: ['Explicit answer'] },
    ]);
    const agents = customAgentService(fixture);
    const fixedAgent = ok(agents.create({
      definition: customDefinition({
        name: 'Fixed Model Agent',
        model: { kind: 'fixed', modelConfigId: FIXED_MODEL_ID },
      }),
      changedBy: { kind: 'user' },
    }));
    const missingAgent = ok(agents.create({
      definition: customDefinition({
        name: 'Missing Model Agent',
        model: { kind: 'fixed', modelConfigId: 'deleted-model' },
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next(
      admitConversationAgentChoice(selectedRequest('fixed-model-default', fixedAgent.id, 'No explicit model', 1, null)),
      () => {},
    );
    expect(fixture.ai.getCalls()[0]).toMatchObject({ modelId: FIXED_MODEL_ID });

    await fixture.flow.next(
      admitConversationAgentChoice(selectedRequest('fixed-model-explicit', fixedAgent.id, 'Explicit model', 2)),
      () => {},
    );
    expect(fixture.ai.getCalls()[1]).toMatchObject({ modelId: 'scripted-test-model' });

    const missingConversationId = 'fixed-model-missing';
    await expect(fixture.flow.next(
      admitConversationAgentChoice(selectedRequest(missingConversationId, missingAgent.id, 'Missing fixed model', 3, null)),
      () => {},
    )).rejects.toThrow(/Missing Model Agent.*deleted-model/);
    expect(fixture.db.prepare(`
      SELECT COUNT(*) AS count FROM events e JOIN runs r ON r.id = e.run_id WHERE r.conversation_id = ?
    `).get(missingConversationId)).toEqual({ count: 0 });
    expect(fixture.db.prepare('SELECT COUNT(*) AS count FROM runs WHERE conversation_id = ?').get(missingConversationId))
      .toEqual({ count: 0 });
    expect(fixture.ai.getCalls()).toHaveLength(2);
    fixture.ai.assertAllTurnsConsumed();
  });

  it('默认 Agent 与插件 Agent 不设上限时保持对话档位', async () => {
    const pluginId = 'cap-gap-fixture-plugin';
    backendPluginRegistry.register({
      meta: {
        id: pluginId,
        name: 'Cap gap fixture',
        version: '1.0.0',
        description: 'Plugin agent fixture',
        developer: 'Linnya',
        builtin: false,
      },
      agentDefinitions: [{
        id: 'plugin_gap_agent',
        promptKey: 'plugin_gap_agent',
        defaultMode: 'agent',
        displayName: 'Plugin Gap Agent',
        description: 'Plugin gap fixture agent',
        config: {
          enableTools: true,
          availableTools: ['shell'],
          modelPolicy: { kind: 'user_primary' },
        },
        task: { systemPromptBuilder: () => 'PLUGIN GAP SYSTEM PROMPT' },
      }],
    });
    setPluginRuntimeStateForTests({
      installedPluginIds: ['platform', pluginId],
      enabledPluginIds: ['platform', pluginId],
    });
    const shellProbe = new ShellPermissionProbe();
    const fixture = await open([
      { toolCalls: [{ id: 'default-shell', name: 'shell', argumentsJson: JSON.stringify({ command: 'true' }) }] },
      { contentChunks: ['Default answer'] },
      { toolCalls: [{ id: 'plugin-shell', name: 'shell', argumentsJson: JSON.stringify({ command: 'true' }) }] },
      { contentChunks: ['Plugin answer'] },
    ], [shellProbe], {
      selection: () => ({ permission_level: 'full_access', revision: 1 }),
    });

    await fixture.flow.next({
      conversation_id: 'default-gap',
      new_events: [{ type: 'user_input', content: 'Default agent', source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});
    await fixture.flow.next({
      conversation_id: 'plugin-gap',
      new_events: [{ type: 'user_input', content: 'Plugin agent', source: 'user', timestamp: 2 }],
      options: { promptKey: 'plugin_gap_agent', model_id: 'scripted-test-model' },
    }, () => {});

    expect(shellProbe.observedPermissions).toHaveLength(2);
    for (const permission of shellProbe.observedPermissions) {
      expect(permission).toMatchObject({
        status: 'available',
        snapshot: { permission_level: 'full_access', source: 'conversation_setting' },
      });
    }
    fixture.ai.assertAllTurnsConsumed();
  });

  it('默认 Agent 用 agent_name 找自定义 Agent 帮忙，子运行沿用通用子 Agent 定义并回交结果', async () => {
    const rootQuery = '请找自定义 Agent 帮忙整理材料。';
    const conversationId = 'custom-helper-basic';
    const fixture = await open(async call => {
      const text = JSON.stringify(call.messages);
      if (text.includes(rootQuery)) {
        const toolResults = call.messages.filter(message => message.role === 'tool');
        if (toolResults.length === 0) {
          return {
            toolCalls: [{
              id: 'helper-call',
              name: 'subagent',
              argumentsJson: JSON.stringify({
                description: '整理材料',
                prompt: '请总结这份材料',
                agent_name: 'Helper Agent',
              }),
            }],
          };
        }
        return { contentChunks: ['父 Agent 已拿到帮忙结果并继续回答。'] };
      }
      return { contentChunks: ['Helper finished summary.'] };
    });
    const agents = customAgentService(fixture);
    const helper = ok(agents.create({
      definition: customDefinition({
        name: 'Helper Agent',
        description: 'Custom helper for tests',
        systemPrompt: 'HELPER CUSTOM INSTRUCTION',
        canDelegate: true,
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: rootQuery, source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});

    const calls = fixture.ai.getCalls();
    expect(calls).toHaveLength(3);
    const rootFirst = calls[0];
    const helperSchema = subagentSchemaOf(rootFirst);
    expect(helperSchema.description).toContain(
      'Agents the user created. To call one, set agent_name instead of subagent_type.'
    );
    expect(helperSchema.parameters.properties?.agent_name).toMatchObject({
      enum: ['Helper Agent'],
    });

    const childCall = calls.find(call =>
      JSON.stringify(call.messages).includes('请总结这份材料')
    );
    if (!childCall) throw new Error('Missing helper model call');
    const childPrompt = systemPromptOfCall(childCall);
    expect(childPrompt).toContain(SUBAGENT_GENERAL_PROMPT.content);
    expect(childPrompt).toContain('<custom_agent>');
    expect(childPrompt).toContain('HELPER CUSTOM INSTRUCTION');
    expect(childPrompt).toContain('named "Helper Agent"');
    expect(childCall.modelId).toBe('scripted-test-model');
    const childTools = toolNamesOf(childCall);
    expect(childTools).not.toContain('subagent');
    expect(childTools).not.toContain('ask');
    expect(childTools).not.toContain('task_write');
    expect(childTools).not.toContain('skill_manage');
    expect(childTools).toContain('read_file');
    expect(childTools).toContain('skill');
    expect(childTools).toContain('generate_image');

    const runs = fixture.db.prepare(
      'SELECT agent_spec_id FROM runs WHERE conversation_id = ? ORDER BY rowid',
    ).all(conversationId) as Array<{ agent_spec_id: string }>;
    expect(runs.map(row => row.agent_spec_id)).toEqual(
      expect.arrayContaining(['default', customAgentDefinitionId(helper.id)])
    );

    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const subagentOutput = events.find(event =>
      event.type === 'tool_output' && event.tool_name === 'subagent'
    );
    expect(subagentOutput).toMatchObject({
      status: 'success',
      data: {
        subagent_type: 'custom_agent',
        agent: { id: customAgentDefinitionId(helper.id), name: 'Helper Agent' },
        model_id: 'scripted-test-model',
        final_answer: 'Helper finished summary.',
      },
    });
    const finalAnswers = events.filter(event => event.type === 'final_answer');
    expect(finalAnswers[finalAnswers.length - 1]).toMatchObject({
      content: '父 Agent 已拿到帮忙结果并继续回答。',
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('自定义 Agent 固定模型时子运行用固定模型，结果记录实际模型', async () => {
    installFixedModelFixture();
    const rootQuery = '找固定模型的自定义 Agent 帮忙';
    const conversationId = 'custom-helper-fixed-model';
    const fixture = await open(async call => {
      const text = JSON.stringify(call.messages);
      if (text.includes(rootQuery)) {
        const hasToolResult = call.messages.some(message => message.role === 'tool');
        return hasToolResult
          ? { contentChunks: ['Parent finished after fixed-model helper.'] }
          : {
              toolCalls: [{
                id: 'fixed-helper-call',
                name: 'subagent',
                argumentsJson: JSON.stringify({
                  description: '固定模型帮忙',
                  prompt: '用固定模型回答',
                  agent_name: 'Fixed Helper',
                }),
              }],
            };
      }
      return { contentChunks: ['Fixed helper answer.'] };
    });
    const agents = customAgentService(fixture);
    const helper = ok(agents.create({
      definition: customDefinition({
        name: 'Fixed Helper',
        model: { kind: 'fixed', modelConfigId: FIXED_MODEL_ID },
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: rootQuery, source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});

    const childCall = fixture.ai.getCalls().find(call =>
      JSON.stringify(call.messages).includes('用固定模型回答')
    );
    expect(childCall).toMatchObject({ modelId: FIXED_MODEL_ID });
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const subagentOutput = events.find(event =>
      event.type === 'tool_output' && event.tool_name === 'subagent'
    );
    expect(subagentOutput).toMatchObject({
      status: 'success',
      data: {
        subagent_type: 'custom_agent',
        agent: { id: customAgentDefinitionId(helper.id), name: 'Fixed Helper' },
        model_id: FIXED_MODEL_ID,
      },
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('帮忙名单只列本项目与不限项目、invocable 的 Agent，排除其他项目、停用、删除和自己', async () => {
    const first = await open(async () => ({ contentChunks: ['done'] }));
    const project1 = createProjectLifecycle(first.db).create({ name: 'Project One' });
    const project2 = createProjectLifecycle(first.db).create({ name: 'Project Two' });
    const agents = customAgentService(first);
    ok(agents.create({
      definition: customDefinition({ name: 'Alpha This Project', projectIds: [project1] }),
      changedBy: { kind: 'user' },
    }));
    ok(agents.create({
      definition: customDefinition({ name: 'Beta Unrestricted', projectIds: [] }),
      changedBy: { kind: 'user' },
    }));
    ok(agents.create({
      definition: customDefinition({ name: 'Gamma Other Project', projectIds: [project2] }),
      changedBy: { kind: 'user' },
    }));
    ok(agents.create({
      definition: customDefinition({ name: 'Delta Disabled', invocable: false }),
      changedBy: { kind: 'user' },
    }));
    const deleted = ok(agents.create({
      definition: customDefinition({ name: 'Epsilon Deleted' }),
      changedBy: { kind: 'user' },
    }));
    ok(agents.delete({ id: deleted.id }));
    const delegator = ok(agents.create({
      definition: customDefinition({ name: 'Zeta Delegator', canDelegate: true }),
      changedBy: { kind: 'user' },
    }));

    const projectConversationId = 'custom-list-project';
    const projectQuery = '列出本项目可找的 Agent';
    await first.eventStore.ensureConversation(projectConversationId, [], project1);
    await first.flow.next({
      conversation_id: projectConversationId,
      project_id: project1,
      new_events: [{ type: 'user_input', content: projectQuery, source: 'user', timestamp: 1 }],
      options: {
        promptKey: 'default',
        model_id: 'scripted-test-model',
        project_metadata: { id: project1, name: 'Project One' },
      },
    }, () => {});
    const projectCall = first.ai.getCalls().find(call =>
      JSON.stringify(call.messages).includes(projectQuery)
    );
    const projectSchema = subagentSchemaOf(projectCall);
    expect(projectSchema.description).toContain('- **Alpha This Project**:');
    expect(projectSchema.description).toContain('- **Beta Unrestricted**:');
    expect(projectSchema.description).toContain('- **Zeta Delegator**:');
    expect(projectSchema.description).not.toContain('Gamma Other Project');
    expect(projectSchema.description).not.toContain('Delta Disabled');
    expect(projectSchema.description).not.toContain('Epsilon Deleted');
    expect(projectSchema.parameters.properties?.agent_name).toMatchObject({
      enum: ['Alpha This Project', 'Beta Unrestricted', 'Zeta Delegator'],
    });

    const selfQuery = '自定义 Agent 开启派活时不能找自己';
    const selfConversationId = 'custom-list-self';
    await first.flow.next(
      admitConversationAgentChoice({
        conversation_id: selfConversationId,
        new_events: [{ type: 'user_input', content: selfQuery, source: 'user', timestamp: 1 }],
        options: {
          selected_agent_id: ConversationSelectedAgentIdSchema.parse(
            customAgentDefinitionId(delegator.id)
          ),
          model_id: 'scripted-test-model',
        },
      }),
      () => {},
    );
    const selfCall = first.ai.getCalls().find(call =>
      JSON.stringify(call.messages).includes(selfQuery)
    );
    const selfSchema = subagentSchemaOf(selfCall);
    expect(selfSchema.description).toContain('- **Beta Unrestricted**:');
    expect(selfSchema.description).not.toContain('Zeta Delegator');
    expect(selfSchema.parameters.properties?.agent_name).toMatchObject({
      enum: ['Beta Unrestricted'],
    });
    first.ai.assertAllTurnsConsumed();
  });

  it('父运行停在提问处期间用户改名改提示词，恢复后仍按开始时冻结的那一版找人', async () => {
    const conversationId = 'custom-helper-paused-version';
    const rootQuery = '先提问，再找旧版帮忙';
    const fixture = await open([
      {
        toolCalls: [{
          id: 'pause-ask',
          name: 'ask',
          argumentsJson: JSON.stringify({
            questions: [{ id: 'answer', type: 'text', question: 'Continue?' }],
          }),
        }],
      },
      {
        toolCalls: [{
          id: 'old-helper-call',
          name: 'subagent',
          argumentsJson: JSON.stringify({
            description: '找旧版',
            prompt: '执行旧版任务',
            agent_name: 'Old Helper Name',
          }),
        }],
      },
      { contentChunks: ['Old helper answered.'] },
      { contentChunks: ['Parent resumed and finished.'] },
    ], [new AskTool()]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({
        name: 'Old Helper Name',
        systemPrompt: 'OLD HELPER PROMPT V1',
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: rootQuery, source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});
    const waiting = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (waiting?.status !== 'awaiting_user') throw new Error('Expected awaiting_user run');

    ok(agents.update({
      id: created.id,
      expectedVersion: 1,
      definition: customDefinition({
        name: 'New Helper Name',
        systemPrompt: 'NEW HELPER PROMPT V2',
      }),
      changedBy: { kind: 'user' },
    }));

    await answerPendingInteraction(fixture, conversationId);

    const childCall = fixture.ai.getCalls().find(call =>
      JSON.stringify(call.messages).includes('执行旧版任务')
    );
    if (!childCall) throw new Error('Missing resumed helper call');
    const childPrompt = systemPromptOfCall(childCall);
    expect(childPrompt).toContain('OLD HELPER PROMPT V1');
    expect(childPrompt).not.toContain('NEW HELPER PROMPT V2');
    expect(childPrompt).toContain('named "Old Helper Name"');
    expect(childPrompt).not.toContain('named "New Helper Name"');
    expect(await fixture.flow.getActiveForegroundRun(conversationId)).toMatchObject({ run: null });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('名单外名字和不可用的固定模型都作为工具调用失败交回父 Agent，父运行继续回答', async () => {
    const conversationId = 'custom-helper-errors';
    const fixture = await open([
      {
        toolCalls: [{
          id: 'missing-name',
          name: 'subagent',
          argumentsJson: JSON.stringify({
            description: '找不存在',
            prompt: '执行',
            agent_name: 'Nobody',
          }),
        }],
      },
      {
        toolCalls: [{
          id: 'missing-model',
          name: 'subagent',
          argumentsJson: JSON.stringify({
            description: '找固定模型缺失',
            prompt: '执行',
            agent_name: 'Broken Model Agent',
          }),
        }],
      },
      { contentChunks: ['Parent recovered from both tool failures.'] },
    ]);
    const agents = customAgentService(fixture);
    ok(agents.create({
      definition: customDefinition({ name: 'Available Helper' }),
      changedBy: { kind: 'user' },
    }));
    const broken = ok(agents.create({
      definition: customDefinition({
        name: 'Broken Model Agent',
        model: { kind: 'fixed', modelConfigId: 'missing-fixed-model' },
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: '测试失败交回', source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});

    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const outputOf = (id: string) => events.find(event =>
      event.type === 'tool_output' && event.tool_call_id === id
    );
    expect(outputOf('missing-name')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('unknown agent_name "Nobody"; available agents: Available Helper, Broken Model Agent'),
    });
    expect(outputOf('missing-model')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('Broken Model Agent'),
    });
    expect(outputOf('missing-model')).toMatchObject({
      error: expect.stringContaining('missing-fixed-model'),
    });
    const finalAnswers = events.filter(event => event.type === 'final_answer');
    expect(finalAnswers[finalAnswers.length - 1]).toMatchObject({
      content: 'Parent recovered from both tool failures.',
    });
    expect(fixture.db.prepare(
      'SELECT COUNT(*) AS count FROM runs WHERE conversation_id = ? AND agent_spec_id = ?',
    ).get(conversationId, customAgentDefinitionId(broken.id))).toEqual({ count: 0 });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('自定义 Agent 帮忙时沿用父级与自身权限上限中较低的档位', async () => {
    const shellProbe = new ShellPermissionProbe();
    const conversationId = 'custom-helper-permission';
    const rootQuery = '让只读帮忙 Agent 执行命令';
    const fixture = await open([
      {
        toolCalls: [{
          id: 'helper-permission-call',
          name: 'subagent',
          argumentsJson: JSON.stringify({
            description: '只读帮忙',
            prompt: '尝试执行命令',
            agent_name: 'Read Only Helper',
          }),
        }],
      },
      {
        toolCalls: [{
          id: 'child-shell',
          name: 'shell',
          argumentsJson: JSON.stringify({ command: 'true' }),
        }],
      },
      { contentChunks: ['Read-only helper finished.'] },
      { contentChunks: ['Parent finished after capped helper.'] },
    ], [shellProbe], {
      selection: () => ({ permission_level: 'full_access', revision: 1 }),
    });
    const agents = customAgentService(fixture);
    ok(agents.create({
      definition: customDefinition({
        name: 'Read Only Helper',
        permissionCap: 'read_only',
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', content: rootQuery, source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});

    expect(shellProbe.observedPermissions).toHaveLength(1);
    expect(shellProbe.observedPermissions[0]).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'read_only', source: 'conversation_setting' },
    });
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const finalAnswers = events.filter(event => event.type === 'final_answer');
    expect(finalAnswers[finalAnswers.length - 1]).toMatchObject({
      content: 'Parent finished after capped helper.',
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('点名其他项目且关闭可主动找它的 Agent 能被找到，下一条没点名就找不到', async () => {
    const conversationId = 'custom-mentioned-other-project';
    const rootQuery = '请找其他项目里关闭主动找人的 Agent';
    const retryQuery = '这一次不点名再找它';
    const fixture = await open(async call => {
      if (isSubagentGeneralCall(call)) return { contentChunks: ['Mentioned child finished.'] };
      if (lastUserContentOf(call).includes(rootQuery)) {
        return lastMessageIsToolResult(call)
          ? { contentChunks: ['Found mentioned agent.'] }
          : {
              toolCalls: [{
                id: 'mentioned-project-call',
                name: 'subagent',
                argumentsJson: JSON.stringify({
                  description: '点名其他项目',
                  prompt: '执行点名任务',
                  agent_name: 'Other Project Hidden',
                }),
              }],
            };
      }
      if (lastUserContentOf(call).includes(retryQuery)) {
        return lastMessageIsToolResult(call)
          ? { contentChunks: ['Second turn did not find the agent.'] }
          : {
              toolCalls: [{
                id: 'unmentioned-project-call',
                name: 'subagent',
                argumentsJson: JSON.stringify({
                  description: '没点名再找',
                  prompt: '这次不点名',
                  agent_name: 'Other Project Hidden',
                }),
              }],
            };
      }
      throw new Error(`Unexpected model call: ${JSON.stringify(call.messages)}`);
    });
    const project1 = createProjectLifecycle(fixture.db).create({ name: 'Mention Project One' });
    const project2 = createProjectLifecycle(fixture.db).create({ name: 'Mention Project Two' });
    const agents = customAgentService(fixture);
    const hidden = ok(agents.create({
      definition: customDefinition({
        name: 'Other Project Hidden',
        projectIds: [project2],
        invocable: false,
      }),
      changedBy: { kind: 'user' },
    }));
    await fixture.eventStore.ensureConversation(conversationId, [], project1);

    await fixture.flow.next({
      conversation_id: conversationId,
      project_id: project1,
      new_events: [{
        type: 'user_input',
        content: rootQuery,
        source: 'user',
        timestamp: 1,
        metadata: {
          mentioned_agents: [{
            agent_id: customAgentDefinitionId(hidden.id),
            name: 'Other Project Hidden',
          }],
        },
      }],
      options: {
        promptKey: 'default',
        model_id: 'scripted-test-model',
        project_metadata: { id: project1, name: 'Mention Project One' },
      },
    }, () => {});

    const firstCall = fixture.ai.getCalls().find(call =>
      !isSubagentGeneralCall(call) && lastUserContentOf(call).includes(rootQuery)
    );
    expect(subagentSchemaOf(firstCall).parameters.properties?.agent_name).toMatchObject({
      enum: ['Other Project Hidden'],
    });
    const firstEvents = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    expect(firstEvents.find(event =>
      event.type === 'tool_output' && event.tool_call_id === 'mentioned-project-call'
    )).toMatchObject({ status: 'success' });

    await fixture.flow.next({
      conversation_id: conversationId,
      project_id: project1,
      new_events: [{ type: 'user_input', content: retryQuery, source: 'user', timestamp: 2 }],
      options: {
        promptKey: 'default',
        model_id: 'scripted-test-model',
        project_metadata: { id: project1, name: 'Mention Project One' },
      },
    }, () => {});

    const secondCall = fixture.ai.getCalls().find(call =>
      !isSubagentGeneralCall(call) && lastUserContentOf(call).includes(retryQuery)
    );
    const secondSchema = subagentSchemaOf(secondCall);
    expect(secondSchema.parameters.properties).not.toHaveProperty('agent_name');
    expect(secondSchema.description).not.toContain('Other Project Hidden');
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 200 })).events;
    expect(events.find(event =>
      event.type === 'tool_output' && event.tool_call_id === 'unmentioned-project-call'
    )).toMatchObject({
      status: 'error',
      error: expect.stringContaining('unknown agent_name "Other Project Hidden"'),
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('关闭派活的自定义 Agent 没点名没有 subagent，点名后只能找被点名的', async () => {
    const conversationId = 'custom-mentioned-no-delegate';
    const noMentionQuery = '不点名的普通消息';
    const mentionQuery = '点名 Target A 来帮忙';
    const fixture = await open(async call => {
      if (isSubagentGeneralCall(call)) {
        if (JSON.stringify(call.messages).includes('目标任务')) return { contentChunks: ['Target A finished.'] };
        throw new Error(`Unexpected child call: ${JSON.stringify(call.messages)}`);
      }
      if (lastUserContentOf(call).includes(noMentionQuery)) {
        return { contentChunks: ['No mention answer.'] };
      }
      if (lastUserContentOf(call).includes(mentionQuery)) {
        if (lastMessageIsToolResult(call)) return { contentChunks: ['Mention answer done.'] };
        return {
          toolCalls: [
            {
              id: 'named-target',
              name: 'subagent',
              argumentsJson: JSON.stringify({
                description: '点名目标',
                prompt: '目标任务',
                agent_name: 'Target A',
              }),
            },
            {
              id: 'other-target',
              name: 'subagent',
              argumentsJson: JSON.stringify({
                description: '目标 B',
                prompt: '目标任务 B',
                agent_name: 'Target B',
              }),
            },
            {
              id: 'builtin-target',
              name: 'subagent',
              argumentsJson: JSON.stringify({
                description: '内置目标',
                prompt: '内置任务',
                subagent_type: 'general',
              }),
            },
          ],
        };
      }
      throw new Error(`Unexpected model call: ${JSON.stringify(call.messages)}`);
    });
    const agents = customAgentService(fixture);
    const current = ok(agents.create({
      definition: customDefinition({ name: 'No Delegate Current', canDelegate: false }),
      changedBy: { kind: 'user' },
    }));
    const targetA = ok(agents.create({
      definition: customDefinition({ name: 'Target A' }),
      changedBy: { kind: 'user' },
    }));
    const targetB = ok(agents.create({
      definition: customDefinition({ name: 'Target B' }),
      changedBy: { kind: 'user' },
    }));
    const requestFor = (content: string, timestamp: number, metadata?: Record<string, unknown>) =>
      admitConversationAgentChoice({
        conversation_id: conversationId,
        new_events: [{
          type: 'user_input',
          content,
          source: 'user',
          timestamp,
          ...(metadata ? { metadata } : {}),
        }],
        options: {
          selected_agent_id: ConversationSelectedAgentIdSchema.parse(
            customAgentDefinitionId(current.id)
          ),
          model_id: 'scripted-test-model',
        },
      });

    await fixture.flow.next(requestFor(noMentionQuery, 1), () => {});
    const noMentionCall = fixture.ai.getCalls().find(call =>
      lastUserContentOf(call).includes(noMentionQuery)
    );
    expect(toolNamesOf(noMentionCall)).not.toContain('subagent');

    await fixture.flow.next(requestFor(mentionQuery, 2, {
      mentioned_agents: [{
        agent_id: customAgentDefinitionId(targetA.id),
        name: 'Target A',
      }],
    }), () => {});
    const mentionCall = fixture.ai.getCalls().find(call =>
      !isSubagentGeneralCall(call) && lastUserContentOf(call).includes(mentionQuery)
    );
    const mentionSchema = subagentSchemaOf(mentionCall);
    expect(mentionSchema.parameters.properties).not.toHaveProperty('subagent_type');
    expect(mentionSchema.parameters.required).toContain('agent_name');
    expect(mentionSchema.parameters.properties?.agent_name).toMatchObject({
      enum: ['Target A'],
    });
    expect(mentionSchema.description).not.toContain('subagent_type');
    expect(mentionSchema.description).not.toContain('general');

    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 300 })).events;
    const outputOf = (id: string) => events.find(event =>
      event.type === 'tool_output' && event.tool_call_id === id
    );
    expect(outputOf('named-target')).toMatchObject({
      status: 'success',
      data: {
        subagent_type: 'custom_agent',
        agent: { id: customAgentDefinitionId(targetA.id), name: 'Target A' },
      },
    });
    expect(outputOf('other-target')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('unknown agent_name "Target B"'),
    });
    expect(outputOf('builtin-target')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('unknown subagent_type "general"'),
    });
    expect(fixture.db.prepare(
      'SELECT COUNT(*) AS count FROM runs WHERE conversation_id = ? AND agent_spec_id = ?',
    ).get(conversationId, customAgentDefinitionId(targetB.id))).toEqual({ count: 0 });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('被点名的 Agent 收到用户原文和引用，没被点名的主动帮忙不附', async () => {
    const conversationId = 'custom-mentioned-user-context';
    const rootQuery = '请 @Named Helper 查看这段内容';
    const quoteText = 'QUOTED-PASSAGE-123';
    const fixture = await open(async call => {
      if (isSubagentGeneralCall(call)) {
        const text = JSON.stringify(call.messages);
        if (text.includes('NAMED-HANDOFF-PROMPT')) return { contentChunks: ['Named done.'] };
        if (text.includes('OTHER-HANDOFF-PROMPT')) return { contentChunks: ['Other done.'] };
        throw new Error(`Unexpected child call: ${text}`);
      }
      if (lastMessageIsToolResult(call)) return { contentChunks: ['Parent final.'] };
      if (lastUserContentOf(call).includes(rootQuery)) {
        return {
          toolCalls: [
            {
              id: 'named-sub',
              name: 'subagent',
              argumentsJson: JSON.stringify({
                description: '给点名者的描述',
                prompt: 'NAMED-HANDOFF-PROMPT',
                agent_name: 'Named Helper',
              }),
            },
            {
              id: 'other-sub',
              name: 'subagent',
              argumentsJson: JSON.stringify({
                description: '给没点名者的描述',
                prompt: 'OTHER-HANDOFF-PROMPT',
                agent_name: 'Other Helper',
              }),
            },
          ],
        };
      }
      throw new Error(`Unexpected parent call: ${JSON.stringify(call.messages)}`);
    });
    const agents = customAgentService(fixture);
    const named = ok(agents.create({
      definition: customDefinition({ name: 'Named Helper' }),
      changedBy: { kind: 'user' },
    }));
    ok(agents.create({
      definition: customDefinition({ name: 'Other Helper' }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{
        type: 'user_input',
        content: rootQuery,
        source: 'user',
        timestamp: 1,
        metadata: {
          mentioned_agents: [{
            agent_id: customAgentDefinitionId(named.id),
            name: 'Named Helper',
          }],
          user_quote: {
            items: [{
              quote_id: `reference-${'1'.repeat(32)}`,
              plugin_id: 'platform',
              kind: 'text-selection',
              text: quoteText,
            }],
          },
        },
      }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});

    const calls = fixture.ai.getCalls();
    const namedChild = calls.find(call =>
      isSubagentGeneralCall(call) && JSON.stringify(call.messages).includes('NAMED-HANDOFF-PROMPT')
    );
    const otherChild = calls.find(call =>
      isSubagentGeneralCall(call) && JSON.stringify(call.messages).includes('OTHER-HANDOFF-PROMPT')
    );
    if (!namedChild || !otherChild) throw new Error('Missing child calls');
    const namedText = JSON.stringify(namedChild.messages);
    expect(namedText).toContain(rootQuery);
    expect(namedText).toContain(quoteText);
    expect(namedText).toContain('<user_original_message>');
    expect(namedText).toContain('<user_quote>');
    const otherText = JSON.stringify(otherChild.messages);
    expect(otherText).not.toContain(rootQuery);
    expect(otherText).not.toContain(quoteText);
    expect(otherText).not.toContain('<user_original_message>');

    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const namedDecision = events.find(event =>
      event.type === 'tool_call_decision' && event.tool_call_id === 'named-sub'
    );
    expect(namedDecision).toMatchObject({
      payload: {
        args: {
          description: '给点名者的描述',
          prompt: 'NAMED-HANDOFF-PROMPT',
          agent_name: 'Named Helper',
        },
      },
    });
    expect(events.find(event =>
      event.type === 'tool_output' && event.tool_call_id === 'named-sub'
    )).toMatchObject({
      status: 'success',
      data: { description: '给点名者的描述' },
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('点名后停下等待用户期间改名并删除被点名 Agent，回答后仍按原名字和版本找到它', async () => {
    const conversationId = 'custom-mentioned-paused-deleted';
    const rootQuery = '先提问，再点名找原来的 Agent';
    const fixture = await open([
      {
        toolCalls: [{
          id: 'mention-pause-ask',
          name: 'ask',
          argumentsJson: JSON.stringify({
            questions: [{ id: 'answer', type: 'text', question: 'Continue?' }],
          }),
        }],
      },
      {
        toolCalls: [{
          id: 'mention-old-call',
          name: 'subagent',
          argumentsJson: JSON.stringify({
            description: '找旧版点名者',
            prompt: '执行旧版点名任务',
            agent_name: 'Mentioned Old Name',
          }),
        }],
      },
      { contentChunks: ['Mentioned old helper answered.'] },
      { contentChunks: ['Parent after deleted mention.'] },
    ], [new AskTool()]);
    const agents = customAgentService(fixture);
    const created = ok(agents.create({
      definition: customDefinition({
        name: 'Mentioned Old Name',
        systemPrompt: 'MENTIONED OLD PROMPT V1',
      }),
      changedBy: { kind: 'user' },
    }));

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{
        type: 'user_input',
        content: rootQuery,
        source: 'user',
        timestamp: 1,
        metadata: {
          mentioned_agents: [{
            agent_id: customAgentDefinitionId(created.id),
            name: 'Mentioned Old Name',
          }],
        },
      }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, () => {});
    const waiting = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (waiting?.status !== 'awaiting_user') throw new Error('Expected awaiting_user run');
    const descriptor = await fixture.runtime.runDescriptors?.load(waiting.run_id);
    expect(descriptor?.request.mentionedAgents).toEqual([{
      agent_id: customAgentDefinitionId(created.id),
      name: 'Mentioned Old Name',
    }]);
    expect(descriptor?.request.callableAgents).toMatchObject([{
      agentId: created.id,
      name: 'Mentioned Old Name',
      promptKey: customAgentPromptKey(created.id, 1, 'helper'),
    }]);

    ok(agents.update({
      id: created.id,
      expectedVersion: 1,
      definition: customDefinition({
        name: 'Mentioned New Name',
        systemPrompt: 'MENTIONED NEW PROMPT V2',
      }),
      changedBy: { kind: 'user' },
    }));
    ok(agents.delete({ id: created.id }));

    await answerPendingInteraction(fixture, conversationId);
    const childCall = fixture.ai.getCalls().find(isSubagentGeneralCall);
    if (!childCall) throw new Error('Missing resumed child call');
    const childPrompt = systemPromptOfCall(childCall);
    expect(childPrompt).toContain('MENTIONED OLD PROMPT V1');
    expect(childPrompt).not.toContain('MENTIONED NEW PROMPT V2');
    expect(childPrompt).toContain('named "Mentioned Old Name"');
    expect(childPrompt).not.toContain('named "Mentioned New Name"');
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    expect(events.find(event =>
      event.type === 'tool_output' && event.tool_call_id === 'mention-old-call'
    )).toMatchObject({
      status: 'success',
      data: {
        subagent_type: 'custom_agent',
        agent: {
          id: customAgentDefinitionId(created.id),
          name: 'Mentioned Old Name',
        },
      },
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('历史读取和重新生成都保留点名', async () => {
    const conversationId = 'custom-mentioned-history';
    const messageId = 'mentioned-history-message';
    const fixture = await open(async () => ({ contentChunks: ['unused'] }));
    const agents = customAgentService(fixture);
    const target = ok(agents.create({
      definition: customDefinition({ name: 'History Mentioned' }),
      changedBy: { kind: 'user' },
    }));
    const metadata = {
      mentioned_agents: [{
        agent_id: customAgentDefinitionId(target.id),
        name: 'History Mentioned',
      }],
    };

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{
        type: 'user_input',
        id: messageId,
        content: '原始点名消息',
        source: 'user',
        timestamp: 1,
        metadata,
      }],
      options: { promptKey: 'default', model_id: 'scripted-test-model', persist_only: true },
    }, () => {});
    const before = readTail(fixture.db, conversationId, 20);
    if (before.status !== 'ready') throw new Error('Expected ready projection');
    expect(before.messages.find(message => message.message_type === 'user_input')).toMatchObject({
      message_id: messageId,
      payload: { mentioned_agents: metadata.mentioned_agents },
    });

    await fixture.flow.next({
      conversation_id: conversationId,
      new_events: [{
        type: 'user_input',
        id: messageId,
        content: '重新生成后的点名消息',
        source: 'user',
        timestamp: 2,
        attachment_selection: { mode: 'preserve' },
        metadata,
      }],
      options: {
        promptKey: 'default',
        model_id: 'scripted-test-model',
        persist_only: true,
        truncateFromMessageId: messageId,
        truncateReason: 'regenerate',
      },
    }, () => {});
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    expect(events.find(event => event.type === 'user_input')).toMatchObject({
      id: messageId,
      raw_content: '重新生成后的点名消息',
      metadata,
    });
    const after = readTail(fixture.db, conversationId, 20);
    if (after.status !== 'ready') throw new Error('Expected ready projection after regenerate');
    expect(after.messages.find(message => message.message_type === 'user_input')).toMatchObject({
      message_id: messageId,
      content: '重新生成后的点名消息',
      payload: { mentioned_agents: metadata.mentioned_agents },
    });
  });
});
