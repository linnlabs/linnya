import Database from 'better-sqlite3';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';
import type { ConversationExternalSender } from '@app/schemas';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import { createRuntimeCustomAgents } from '../../custom-agents';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { createSqliteCustomAgents, getCustomAgentsSchemaProviders } from 'src/domains/custom-agents';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { providerAccountRegistry } from 'src/domains/provider-account';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { createUserCustomizations } from '../../user-customizations';
import { createCoreCli } from '../orchestration/createCoreCli';

const activity = {
  runs: { readCandidates: async () => { throw new Error('unused'); } },
  approvals: { readControlPending: () => { throw new Error('unused'); } },
};

const roots: string[] = [];
const databases: Database.Database[] = [];
let db: Database.Database;
let cli: ReturnType<typeof createCoreCli>;
let root: string;
let seedId = 0;

function definition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Fixture',
    description: 'Fixture description',
    systemPrompt: 'Fixture prompt',
    icon: { kind: 'text', text: 'F' },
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

function insertRun(input: {
  id: string;
  conversationId?: string;
  parentRunId?: string | null;
  agentSpecId?: string | null;
  metadata?: Record<string, unknown> | null;
}): void {
  db.prepare(
    `INSERT INTO runs (id, conversation_id, parent_run_id, agent_spec_id, metadata_json)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.conversationId ?? 'conv-1',
    input.parentRunId ?? null,
    input.agentSpecId === undefined ? 'default' : input.agentSpecId,
    input.metadata === undefined || input.metadata === null ? null : JSON.stringify(input.metadata),
  );
}

function seedAgent(input: {
  id?: string;
  overrides?: Partial<CustomAgentDefinition>;
} = {}) {
  const id = input.id ?? `seed-${++seedId}`;
  // 只为种子行提供稳定 id，CLI 自己仍用组合根服务。
  const creator = createSqliteCustomAgents(db, {
    reservedNames: () => [],
    now: () => Date.now(),
    newId: () => id,
  });
  const outcome = creator.create({ definition: definition(input.overrides), changedBy: { kind: 'user' } });
  if (outcome.status !== 'ok') throw new Error(`seed failed: ${outcome.code}`);
  return outcome.agent;
}

interface RunContext {
  readonly conversationId?: string;
  readonly agentRunId?: string;
  readonly projectId?: string;
  readonly externalSender?: ConversationExternalSender;
}

async function run(
  argv: readonly string[],
  context: RunContext = {},
): Promise<BackendPluginCliResult & { access?: unknown }> {
  const preparation = await cli.prepare({ argv: ['agents', ...argv], invocationId: 'test', conversationRoot: root });
  if (preparation.status === 'requires_file') throw new Error('Unexpected file request');
  if (preparation.status === 'completed') return preparation.result;
  const result = await preparation.plan.execute({
    hostContext: null,
    signal: new AbortController().signal,
    ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId }),
    ...(context.agentRunId === undefined ? {} : { agentRunId: context.agentRunId }),
    ...(context.projectId === undefined ? {} : { projectId: context.projectId }),
    ...(context.externalSender === undefined ? {} : { externalSender: context.externalSender }),
  });
  return { ...result, access: preparation.plan.access };
}

async function writePrompt(name: string, content: string | Uint8Array): Promise<void> {
  await writeFile(path.join(root, name), content);
}

function chatModel(id: string): ModelConfig {
  return {
    id,
    model_name: `${id}-upstream`,
    catalog_source: 'account',
    credential_reference: { kind: 'provider_account', account_id: 'account-1' },
    capabilities: ['chat'],
    ui_visibility: ['chat'],
    display_name: id,
    description: '',
    inference_route: {
      api_surface: 'openai_responses',
      capability_id: 'ai-sdk:openai-responses',
      endpoint_id: 'endpoint-1',
      endpoint_model_id: `${id}-upstream`,
      base_url: 'https://example.com/v1',
      auth_profile: 'bearer',
      input_support: { user_image: true, tool_result_image: false },
      usage: { response_usage: 'provider_reported_optional' },
      continuation: { tool_replay: 'optional' },
      context_window_tokens: 128_000,
      max_output_tokens: 16_384,
    },
  };
}

function installModels(ids: readonly string[]): void {
  const models = ids.map(chatModel);
  vi.spyOn(modelCatalog, 'getModel').mockImplementation(id => models.find(model => model.id === id));
  vi.spyOn(modelCatalog, 'getModels').mockReturnValue(models);
  vi.spyOn(modelCatalog, 'getInferenceEndpoints').mockReturnValue([]);
  vi.spyOn(modelCatalog, 'hasCredential').mockReturnValue(true);
  vi.spyOn(providerAccountRegistry, 'hasCredential').mockReturnValue(true);
}

function parseJson(stdout: string): Record<string, unknown> {
  return JSON.parse(stdout) as Record<string, unknown>;
}

beforeEach(async () => {
  seedId = 0;
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  databases.push(db);
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
  for (const provider of getCustomAgentsSchemaProviders()) {
    for (const statement of provider.getSchema()) db.exec(statement);
  }
  db.exec(`
    CREATE TABLE runs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      parent_run_id TEXT,
      agent_spec_id TEXT,
      metadata_json TEXT
    );
  `);
  db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('p1', 'Project One');
  db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('p2', 'Project Two');
  insertRun({ id: 'run-default' });
  const customizations = createUserCustomizations(db, {
    publishCustomAgentsChanged() {},
  });
  cli = createCoreCli(db, 8000, createNodePhysicalFileReader(), createVisionForegroundMask(), activity, { environment: 'agent_shell', readUserCustomizations: () => customizations });
  root = await mkdtemp(path.join(os.tmpdir(), 'linnya-agents-cli-'));
  roots.push(root);
});

afterEach(async () => {
  vi.restoreAllMocks();
  clearPluginRuntimeStateForTests();
  for (const database of databases.splice(0)) database.close();
  for (const directory of roots.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('linnya agents create', () => {
  it('applies defaults, strips a UTF-8 BOM, records the default-agent run and skips later-used colors', async () => {
    seedAgent({ overrides: { name: 'Seed', color: { background: 'teal', tone: 'soft', glyph: null } } });
    await writePrompt('review.md', `\uFEFF检查论证和用词。`);
    const result = await run([
      'create', '--name', '审稿', '--description', '检查文稿的论证和用词。', '--prompt-file', 'review.md',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    expect(result).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'write', conversationFiles: 'read',
    }) });
    const receipt = parseJson(result.stdout);
    expect(receipt).toMatchObject({ name: '审稿', version: 1, created: true });

    const stored = createRuntimeCustomAgents(db).read(String(receipt.id));
    if (stored.status !== 'ok') throw new Error('created agent should be readable');
    expect(stored.agent.definition).toMatchObject({
      name: '审稿',
      description: '检查文稿的论证和用词。',
      systemPrompt: '检查论证和用词。',
      icon: { kind: 'text', text: '审' },
      color: { background: 'blue', tone: 'soft', glyph: null },
      skills: { mode: 'all' },
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      invocable: true,
      canDelegate: false,
      projectIds: ['p1'],
    });
    const version = createRuntimeCustomAgents(db).readVersion(String(receipt.id), 1);
    expect(version).toMatchObject({
      status: 'ok',
      version: { changedBy: { kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-default' } },
    });
  });

  it('accepts every option and built-in or text icon sources', async () => {
    installModels(['good-model']);
    await writePrompt('a.md', 'Prompt A');
    await writePrompt('b.md', 'Prompt B');
    await writePrompt('c.md', 'Prompt C');
    const builtin = await run([
      'create', '--name', 'Builtin Agent', '--description', 'Uses builtin options.', '--prompt-file', 'a.md',
      '--icon', 'builtin:briefcase', '--color', 'amber', '--skills', 'linnya-tags,deep-research',
      '--model', 'good-model', '--permission', 'read_only', '--projects', 'p1,p2',
      '--callable', 'off', '--can-delegate', 'on',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    expect(builtin).toMatchObject({ exitCode: 0, stderr: '' });
    const builtinAgent = createRuntimeCustomAgents(db).read(String(parseJson(builtin.stdout).id));
    if (builtinAgent.status !== 'ok') throw new Error('expected readable agent');
    expect(builtinAgent.agent.definition).toMatchObject({
      icon: { kind: 'builtin', id: 'briefcase' },
      color: { background: 'amber', tone: 'soft', glyph: null },
      skills: { mode: 'selected', names: ['linnya-tags', 'deep-research'] },
      model: { kind: 'fixed', modelConfigId: 'good-model' },
      permissionCap: 'read_only',
      projectIds: ['p1', 'p2'],
      invocable: false,
      canDelegate: true,
    });

    for (const [name, icon, expected] of [
      ['Text Agent', 'text:稿', { kind: 'text', text: '稿' }],
    ] as const) {
      const file = `${name}.md`;
      await writePrompt(file, `Prompt for ${name}`);
      const result = await run([
        'create', '--name', name, '--description', `Description for ${name}.`, '--prompt-file', file,
        '--icon', icon, '--skills', 'none', '--model', 'follow', '--permission', 'standard',
        '--projects', 'all',
      ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
      expect(result, name).toMatchObject({ exitCode: 0, stderr: '' });
      const stored = createRuntimeCustomAgents(db).read(String(parseJson(result.stdout).id));
      if (stored.status !== 'ok') throw new Error('expected readable agent');
      expect(stored.agent.definition).toMatchObject({
        icon: expected,
        skills: { mode: 'none' },
        model: { kind: 'inherit' },
        permissionCap: 'standard',
        projectIds: [],
      });
    }
  });

  it('uses a portrait with its own background, hides the unused colors and restores them when switching back', async () => {
    await writePrompt('p.md', 'Prompt');
    const context = { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' };
    const created = await run([
      'create', '--name', 'Portrait Agent', '--description', 'Uses a portrait.', '--prompt-file', 'p.md',
      '--icon', 'portrait:zhouyou',
    ], context);
    expect(created).toMatchObject({ exitCode: 0, stderr: '' });
    const id = String(parseJson(created.stdout).id);
    const read = () => {
      const stored = createRuntimeCustomAgents(db).read(id);
      if (stored.status !== 'ok') throw new Error('expected readable agent');
      return stored.agent.definition;
    };
    const { color } = read();
    expect(read().icon).toEqual({ kind: 'portrait', id: 'zhouyou', background: null });

    const withBackground = await run(['update', id, '--icon', 'portrait:zhouyou:teal'], context);
    expect(parseJson(withBackground.stdout)).toMatchObject({ version: 2, changed: ['icon'] });
    const shown = await run(['show', id], context);
    expect(shown.stdout).toContain('icon: portrait:zhouyou:teal\n');
    expect(shown.stdout).not.toContain('color:');

    const ignoredColor = await run(['update', id, '--color', 'rose'], context);
    expect(ignoredColor).toMatchObject({ exitCode: 1, stdout: '' });
    expect(ignoredColor.stderr).toContain('color_not_applicable');
    expect(ignoredColor.stderr).toContain('portrait:zhouyou:<background color>');

    const unknown = await run(['update', id, '--icon', 'portrait:周游'], context);
    expect(unknown.stderr).toContain('icon_not_found');
    expect(unknown.stderr).toContain('zhouyou  周游');
    const solid = await run(['update', id, '--icon', 'portrait:zhouyou:teal-solid'], context);
    expect(solid).toMatchObject({ exitCode: 2, stdout: '' });

    expect(await run(['update', id, '--icon', 'builtin:briefcase'], context)).toMatchObject({ exitCode: 0 });
    expect(read()).toMatchObject({ icon: { kind: 'builtin', id: 'briefcase' }, color });
  });

  it('defaults projects to unrestricted without a project and rejects a missing --projects this', async () => {
    await writePrompt('p.md', 'Prompt');
    const created = await run([
      'create', '--name', 'No Project', '--description', 'Works anywhere.', '--prompt-file', 'p.md',
    ], { conversationId: 'conv-1', agentRunId: 'run-default' });
    expect(created).toMatchObject({ exitCode: 0, stderr: '' });
    const stored = createRuntimeCustomAgents(db).read(String(parseJson(created.stdout).id));
    if (stored.status !== 'ok') throw new Error('expected readable agent');
    expect(stored.agent.definition.projectIds).toEqual([]);

    const explicitThis = await run([
      'create', '--name', 'This Project', '--description', 'Needs a project.', '--prompt-file', 'p.md',
      '--projects', 'this',
    ], { conversationId: 'conv-1', agentRunId: 'run-default' });
    expect(explicitThis).toMatchObject({ exitCode: 1, stdout: '' });
    expect(explicitThis.stderr).toContain('project');
  });

  it('rejects duplicate names, including built-in agent names', async () => {
    await writePrompt('d.md', 'Prompt');
    const first = await run([
      'create', '--name', 'Same Name', '--description', 'First.', '--prompt-file', 'd.md',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    expect(first.exitCode).toBe(0);
    const duplicate = await run([
      'create', '--name', 'same name', '--description', 'Second.', '--prompt-file', 'd.md',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    expect(duplicate).toMatchObject({ exitCode: 1, stdout: '' });
    expect(duplicate.stderr).toContain('name_conflict');

    const builtin = await run([
      'create', '--name', 'Linnya Agent', '--description', 'Clashes with built-in.', '--prompt-file', 'd.md',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    expect(builtin).toMatchObject({ exitCode: 1, stdout: '' });
    expect(builtin.stderr).toContain('name_conflict');
  });

  it('rejects missing skills, models, built-in icons, and projects; skill and model errors list choices', async () => {
    installModels(['good-model']);
    await writePrompt('v.md', 'Prompt');
    const base = [
      'create', '--name', 'Bad Input', '--description', 'Should fail.', '--prompt-file', 'v.md',
    ];
    const context = { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' };

    const skill = await run([...base, '--skills', 'missing-skill'], context);
    expect(skill.exitCode).toBe(1);
    expect(skill.stderr).toContain('missing-skill');
    expect(skill.stderr).toContain('deep-research');
    expect(skill.stderr).toContain('linnya-tags');

    const model = await run([...base, '--model', 'missing-model'], context);
    expect(model.exitCode).toBe(1);
    expect(model.stderr).toContain('missing-model');
    expect(model.stderr).toContain('good-model');

    const builtinIcon = await run([...base, '--icon', 'builtin:no-such-icon'], context);
    expect(builtinIcon.exitCode).toBe(1);
    expect(builtinIcon.stderr).toContain('icon_not_found');

    const project = await run([...base, '--projects', 'no-such-project'], context);
    expect(project.exitCode).toBe(1);
    expect(project.stderr).toContain('project_not_found');
    expect(project.stderr).toContain('no-such-project');
  });

  it('reports prompt file errors clearly', async () => {
    await writePrompt('empty.md', '');
    await writePrompt('bom-only.md', '\uFEFF');
    await writePrompt('invalid.md', new Uint8Array([0xff, 0xfe, 0xfd]));
    await writePrompt('long.md', 'a'.repeat(40_001));
    const outside = await mkdtemp(path.join(os.tmpdir(), 'linnya-agents-outside-'));
    roots.push(outside);
    await writeFile(path.join(outside, 'outside.md'), 'Outside');

    const context = { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' };
    const create = (file: string) => run([
      'create', '--name', 'Prompt Error', '--description', 'Prompt file check.', '--prompt-file', file,
    ], context);

    expect(await create('empty.md')).toMatchObject({ exitCode: 1, stdout: '' });
    expect((await create('empty.md')).stderr).toContain('empty');
    expect((await create('bom-only.md')).stderr).toContain('empty');
    expect((await create('invalid.md')).stderr).toContain('UTF-8');
    expect((await create('long.md')).stderr).toContain('40000');
    expect((await create('missing.md')).stderr).toContain('prompt_file_unreadable');
    expect((await create(path.join('..', path.basename(outside), 'outside.md'))).stderr).toContain('prompt_file_unreadable');
  });
});

describe('linnya agents update', () => {
  async function createBase(): Promise<string> {
    await writePrompt('base.md', 'Original prompt');
    const created = await run([
      'create', '--name', 'Base Agent', '--description', 'Original description.', '--prompt-file', 'base.md',
      '--icon', 'builtin:person-chef', '--color', 'amber', '--skills', 'linnya-tags', '--projects', 'p1',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    if (created.exitCode !== 0) throw new Error(created.stderr);
    return String(parseJson(created.stdout).id);
  }

  it('changes only the requested field and keeps every other value intact', async () => {
    const id = await createBase();
    const result = await run([
      'update', id, '--description', 'Changed description.',
    ], { conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1' });
    expect(result).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'write', conversationFiles: 'none',
    }) });
    const receipt = parseJson(result.stdout);
    expect(receipt).toMatchObject({ id, name: 'Base Agent', version: 2, changed: ['description'] });
    const stored = createRuntimeCustomAgents(db).read(id);
    if (stored.status !== 'ok') throw new Error('expected readable agent');
    expect(stored.agent.definition).toMatchObject({
      description: 'Changed description.',
      systemPrompt: 'Original prompt',
      icon: { kind: 'builtin', id: 'person-chef' },
      color: { background: 'amber', tone: 'soft', glyph: null },
      skills: { mode: 'selected', names: ['linnya-tags'] },
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      invocable: true,
      canDelegate: false,
      projectIds: ['p1'],
    });
  });

  it('requires --version with --prompt-file, replaces the prompt, and reports stale versions', async () => {
    const id = await createBase();
    await writePrompt('new.md', 'New prompt');
    const missingVersion = await run(['update', id, '--prompt-file', 'new.md'], {
      conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1',
    });
    expect(missingVersion).toMatchObject({ exitCode: 2, stdout: '' });
    expect(missingVersion.stderr).toContain('--version');

    const replaced = await run(['update', id, '--version', '1', '--prompt-file', 'new.md'], {
      conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1',
    });
    expect(replaced).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'write', conversationFiles: 'read',
    }) });
    expect(parseJson(replaced.stdout)).toMatchObject({ version: 2, changed: ['systemPrompt'] });

    const stale = await run(['update', id, '--description', 'Stale write.'], {
      conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1',
    });
    expect(stale.exitCode).toBe(0);
    const conflict = await run(['update', id, '--version', '1', '--description', 'Conflicting write.'], {
      conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1',
    });
    expect(conflict).toMatchObject({ exitCode: 1, stdout: '' });
    expect(conflict.stderr).toContain('version_conflict');
    expect(conflict.stderr).toContain('3');
    const stored = createRuntimeCustomAgents(db).read(id);
    if (stored.status !== 'ok') throw new Error('expected readable agent');
    expect(stored.agent.version).toBe(3);
    expect(stored.agent.definition.description).toBe('Stale write.');
  });

  it('reports no change with exit code 0 and keeps the same version', async () => {
    const id = await createBase();
    const unchanged = await run(['update', id, '--description', 'Original description.'], {
      conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1',
    });
    expect(unchanged).toMatchObject({ exitCode: 0, stderr: '' });
    expect(parseJson(unchanged.stdout)).toMatchObject({ id, version: 1, changed: [] });
    const stored = createRuntimeCustomAgents(db).read(id);
    if (stored.status !== 'ok') throw new Error('expected readable agent');
    expect(stored.agent.version).toBe(1);
  });

  it('does not validate old skills that are no longer installed when renaming', async () => {
    const old = seedAgent({ overrides: {
      name: 'Old Skill Agent',
      skills: { mode: 'selected', names: ['removed-skill'] },
      projectIds: ['p1'],
    } });
    const result = await run(['update', old.id, '--name', 'Renamed Agent'], {
      conversationId: 'conv-1', agentRunId: 'run-default', projectId: 'p1',
    });
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(parseJson(result.stdout)).toMatchObject({ id: old.id, name: 'Renamed Agent', changed: ['name'] });
    const stored = createRuntimeCustomAgents(db).read(old.id);
    if (stored.status !== 'ok') throw new Error('expected readable agent');
    expect(stored.agent.definition.skills).toEqual({ mode: 'selected', names: ['removed-skill'] });
  });
});

describe('who can write agents', () => {
  async function attemptUpdate(runId: string, context: Partial<RunContext> = {}) {
    const agent = seedAgent({ overrides: { name: `Target ${runId}`, projectIds: ['p1'] } });
    return run(['update', agent.id, '--description', 'Attempted change.'], {
      conversationId: 'conv-1',
      agentRunId: runId,
      projectId: 'p1',
      ...context,
    });
  }

  it('allows the default agent root run in a user conversation', async () => {
    const result = await attemptUpdate('run-default');
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
  });

  it('allows the external core_cli entry and records the sender name or null', async () => {
    insertRun({
      id: 'run-external',
      metadata: { externalSender: { entry: 'linnya_cli', name: 'Claude Code' } },
    });
    const withName = await attemptUpdate('run-external', {
      externalSender: { entry: 'linnya_cli', name: 'Claude Code' },
    });
    expect(withName).toMatchObject({ exitCode: 0, stderr: '' });
    const agentId = String(parseJson(withName.stdout).id);
    const version = createRuntimeCustomAgents(db).readVersion(agentId, 2);
    expect(version).toMatchObject({ status: 'ok', version: { changedBy: { kind: 'external', name: 'Claude Code' } } });

    insertRun({ id: 'run-external-anon', metadata: { externalSender: { entry: 'linnya_cli' } } });
    const withoutName = await attemptUpdate('run-external-anon', {
      externalSender: { entry: 'linnya_cli' },
    });
    expect(withoutName).toMatchObject({ exitCode: 0, stderr: '' });
    const anonId = String(parseJson(withoutName.stdout).id);
    const anonVersion = createRuntimeCustomAgents(db).readVersion(anonId, 2);
    expect(anonVersion).toMatchObject({ status: 'ok', version: { changedBy: { kind: 'external', name: null } } });
  });

  it.each([
    ['a scheduled run', { id: 'run-scheduled', agentSpecId: 'scheduled_default' }],
    ['an agent called for help by the default agent', { id: 'run-child', parentRunId: 'run-default', agentSpecId: 'default' }],
    ['a custom agent', { id: 'run-custom', agentSpecId: 'custom:abc' }],
    ['another built-in agent', { id: 'run-research', agentSpecId: 'research_v1' }],
    ['a run of another conversation', { id: 'run-elsewhere', conversationId: 'conv-2' }],
  ])('rejects %s and leaves the agent unchanged', async (_label, record) => {
    insertRun(record);
    const agent = seedAgent({ overrides: { projectIds: ['p1'] } });
    const result = await run(['update', agent.id, '--description', 'Attempted change.'], {
      conversationId: 'conv-1', agentRunId: record.id, projectId: 'p1',
    });
    expect(result).toMatchObject({ exitCode: 77, stdout: '' });
    expect(result.stderr.trim()).not.toBe('');
    expect(createRuntimeCustomAgents(db).read(agent.id)).toMatchObject({ status: 'ok', agent: { version: 1 } });
  });
});

describe('linnya agents list and show', () => {
  it('lists project plus unrestricted by default, marks other projects with --all, and only unrestricted without a project', async () => {
    const local = seedAgent({ overrides: { name: 'Local', description: 'Local desc', projectIds: ['p1'] } });
    const global = seedAgent({ overrides: { name: 'Global', description: 'Global desc', projectIds: [] } });
    const other = seedAgent({ overrides: { name: 'Other', description: 'Other desc', projectIds: ['p2'] } });

    const defaults = await run(['list'], { projectId: 'p1' });
    expect(defaults).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'required', conversationFiles: 'none',
    }) });
    expect(defaults.stdout).toContain(local.id);
    expect(defaults.stdout).toContain(global.id);
    expect(defaults.stdout).not.toContain(other.id);
    expect(defaults.stdout).toContain('Local');
    expect(defaults.stdout).toContain('Local desc');

    const all = await run(['list', '--all'], { projectId: 'p1' });
    expect(all.exitCode).toBe(0);
    expect(all.stdout).toContain(local.id);
    expect(all.stdout).toContain(global.id);
    const otherLine = all.stdout.split('\n').find(line => line.includes(other.id));
    expect(otherLine).toContain('Other');
    expect(otherLine?.toLowerCase()).toContain('other');

    const json = await run(['list', '--all', '--json'], { projectId: 'p1' });
    expect(json.exitCode).toBe(0);
    const items = JSON.parse(json.stdout) as Array<{ id: string; otherProjects: boolean }>;
    expect(items.find(item => item.id === other.id)?.otherProjects).toBe(true);
    expect(items.find(item => item.id === local.id)?.otherProjects).toBe(false);
    expect(items.find(item => item.id === global.id)?.otherProjects).toBe(false);

    const noProject = await run(['list']);
    expect(noProject.exitCode).toBe(0);
    expect(noProject.stdout).toContain(global.id);
    expect(noProject.stdout).not.toContain(local.id);
    expect(noProject.stdout).not.toContain(other.id);

    const allWithoutProject = await run(['list', '--all']);
    expect(allWithoutProject.stdout).toContain(local.id);
    expect(allWithoutProject.stdout).toContain(other.id);
  });

  it('resolves four-character prefixes uniquely and reports ambiguity with candidates', async () => {
    const first = seedAgent({ id: 'abcd1111', overrides: { name: 'Alpha', projectIds: ['p1'] } });
    const second = seedAgent({ id: 'abcd2222', overrides: { name: 'Beta', projectIds: ['p1'] } });
    const unique = seedAgent({ id: 'wxyz9999', overrides: { name: 'Unique', projectIds: ['p2'] } });

    const ambiguous = await run(['show', 'abcd']);
    expect(ambiguous).toMatchObject({ exitCode: 1, stdout: '' });
    expect(ambiguous.stderr).toContain(first.id);
    expect(ambiguous.stderr).toContain(second.id);
    expect(ambiguous.stderr).toContain('Alpha');
    expect(ambiguous.stderr).toContain('Beta');

    const short = await run(['show', 'wxy']);
    expect(short.exitCode).toBe(1);
    expect(short.stderr).toContain('4');

    const resolved = await run(['show', 'wxyz']);
    expect(resolved).toMatchObject({ exitCode: 0, stderr: '' });
    expect(resolved.stdout).toContain(unique.id);

    const exact = await run(['show', first.id]);
    expect(exact.exitCode).toBe(0);
    expect(exact.stdout).toContain(first.id);
  });

  it('shows metadata and prompt length without the prompt body, and --prompt outputs only the prompt', async () => {
    const agent = seedAgent({ overrides: {
      name: 'Shown Agent',
      description: 'Shows fields.',
      systemPrompt: 'SECRET PROMPT BODY',
      icon: { kind: 'builtin', id: 'briefcase' },
      color: { background: 'rose', tone: 'soft', glyph: null },
      skills: { mode: 'selected', names: ['linnya-tags'] },
      model: { kind: 'fixed', modelConfigId: 'model-x' },
      permissionCap: 'read_only',
      invocable: false,
      canDelegate: true,
      projectIds: ['p1', 'p2'],
    } });
    const shown = await run(['show', agent.id]);
    expect(shown).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'required', conversationFiles: 'none',
    }) });
    expect(shown.stdout).toContain('version: 1');
    expect(shown.stdout).toContain('Shown Agent');
    expect(shown.stdout).toContain('Shows fields.');
    expect(shown.stdout).toContain('builtin:briefcase');
    expect(shown.stdout).toContain('color: rose');
    expect(shown.stdout).toContain('icon color: follow');
    expect(shown.stdout).toContain('linnya-tags');
    expect(shown.stdout).toContain('model-x');
    expect(shown.stdout).toContain('read_only');
    expect(shown.stdout).toContain('Project One (p1)');
    expect(shown.stdout).toContain('Project Two (p2)');
    expect(shown.stdout).toContain('callable: off');
    expect(shown.stdout).toContain('canDelegate: on');
    expect(shown.stdout).toContain(String('SECRET PROMPT BODY'.length));
    expect(shown.stdout).not.toContain('SECRET PROMPT BODY');

    const json = await run(['show', agent.id, '--json']);
    expect(json.exitCode).toBe(0);
    const parsed = parseJson(json.stdout);
    expect(parsed).toMatchObject({
      id: agent.id,
      version: 1,
      name: 'Shown Agent',
      promptLength: 'SECRET PROMPT BODY'.length,
    });
    expect(JSON.stringify(parsed)).not.toContain('SECRET PROMPT BODY');

    const prompt = await run(['show', agent.id, '--prompt']);
    expect(prompt).toMatchObject({ exitCode: 0, stdout: 'SECRET PROMPT BODY', stderr: '' });
  });
});
