import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@plugin/backend/pluginIpcRuntime', () => ({
  clearBackendPluginIpcHandlersForPlugin: vi.fn(),
  registerBackendPluginIpcHandler: vi.fn(),
}));
// 平台插件自带的运行效果（文本测量、系统字体）依赖 App 装配的端口，与本合同无关；只去掉这两项，
// 其余平台贡献（子代理工具等）照常参与模型可见面。
vi.mock('../builtin/platform.backend', async importOriginal => {
  const actual = await importOriginal<typeof import('../builtin/platform.backend')>();
  return { ...actual, platformBackendPlugin: { ...actual.platformBackendPlugin, runtimeEffects: [] } };
});

import type { PluginMeta } from '@app/schemas';
import { BaseTool, type ToolParameterSchema } from 'src/tools/types';
import { toolRegistry } from 'src/app-hosts/linnya/adapters/tools/toolRegistry';
import { clearRegisteredAgentTaskCache, getAgentTask } from 'src/app-hosts/linnya/agent-registry/agentTaskResolver';
import { buildSkillCatalogXml } from 'src/features/skills/catalog';
import { invalidateSkillCache } from 'src/features/skills/discovery';
import { clearPluginSkillSourceRootsForTests } from 'src/features/skills/pluginSkillSources';
import { PluginStateService } from 'src/features/plugins/infrastructure/sqlite/plugin-state.service';
import { PLUGIN_PLATFORM_STATE_SCHEMAS } from 'src/features/plugins/infrastructure/sqlite/plugin-state.schema';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { uninstallPluginLifecycle } from 'src/features/plugins/install/orchestration/uninstallPluginLifecycle';
import type { ToolSchemaBuildRequest } from '@linnlabs/linnkit/runtime-kernel';
import * as builtin from '../builtin';
import { PLATFORM_PLUGIN_META } from '../builtin/platform-meta';
import * as runtime from '../pluginRuntimeState';
import { backendPluginRegistry } from '../registry';
import { ensurePluginSkillAvailabilityRegistered } from '../skillAvailability';
import { clearSyncedBackendPluginRuntimeEffectsForTests } from '../runtimeEffectRuntime';
import { clearSyncedBackendPluginHiddenWorkersForTests } from '../hiddenWorkerPluginRuntime';
import {
  clearBackendHiddenWorkerRuntimePortForTesting,
  installBackendHiddenWorkerRuntimePort,
} from '../../desktop-capabilities/registry/backendHiddenWorkerRuntimeRegistry';

/**
 * 插件开发标准 T5：卸载（不只是停用）之后，插件贡献的工具、Agent、子代理类型、随包 skill 必须从模型可见面
 * 消失，插件专属的运行效果（例如知识库拉起向量库）不再启动；随包重装后全部恢复。
 * 用真实 SQLite 插件状态表和真实卸载流程，而不是测试用的启用集合覆盖：运行时启用集合要求 installed=1，
 * 这条约束本身也在被测范围内。
 */

const PLUGIN_ID = 'uninstall-surface-fixture';
const TOOL_NAME = 'uninstall_surface_fixture_tool';
const PROMPT_KEY = 'uninstall-surface-fixture-agent';
const SUBAGENT_TYPE = 'uninstall_surface_fixture_subagent';
const SKILL_NAME = 'uninstall-surface-fixture-skill';

class FixtureTool extends BaseTool {
  readonly name = TOOL_NAME;
  readonly description = 'Uninstall surface fixture tool';
  readonly parameters: ToolParameterSchema = { type: 'object', properties: {} };

  async run(): Promise<string> {
    return JSON.stringify({ ok: true });
  }
}

const FIXTURE_META: PluginMeta = {
  id: PLUGIN_ID,
  name: 'Uninstall Surface Fixture',
  version: '1.0.0',
  description: 'Synthetic plugin for the uninstall surface contract',
  developer: 'Linnya',
  builtin: true,
  required: false,
  dependsOn: ['platform'],
};

interface Fixture {
  readonly db: Database.Database;
  readonly root: string;
  readonly userPluginRoot: string;
  readonly skillRoot: string;
  readonly effectEvents: string[];
  readonly state: PluginStateService;
}

let fixture: Fixture | null = null;

function requireFixture(): Fixture {
  if (!fixture) throw new Error('fixture not prepared');
  return fixture;
}

function registerFixturePlugin(current: Fixture): void {
  backendPluginRegistry.register({
    meta: FIXTURE_META,
    toolClasses: [FixtureTool],
    agentDefinitions: [{
      id: PROMPT_KEY,
      promptKey: PROMPT_KEY,
      defaultMode: 'agent',
      description: 'Uninstall surface fixture agent',
      config: { enableTools: true, availableTools: [TOOL_NAME] },
      task: { systemPromptBuilder: () => 'Uninstall surface fixture prompt' },
    }],
    subagentTypes: [{
      type: SUBAGENT_TYPE,
      promptKey: PROMPT_KEY,
      description: 'Uninstall surface fixture subagent',
    }],
    skillResourceRoots: [current.skillRoot],
    runtimeEffects: [{
      id: `${PLUGIN_ID}-dedicated-process`,
      activate() { current.effectEvents.push('started'); },
      deactivate() { current.effectEvents.push('stopped'); },
    }],
  });
}

/** 模拟一次启动：重新装配内置与插件贡献，再按数据库里的启用事实同步运行资源与工具表。 */
async function startHost(current: Fixture): Promise<void> {
  builtin.resetBackendPluginRegistrationForRuntimeChange();
  builtin.ensureBuiltinBackendPluginsRegistered({ applicationVersion: '0.0.38' });
  registerFixturePlugin(current);
  await builtin.syncRegisteredBackendPluginRuntimeResources();
  refreshModelSurface();
}

function refreshModelSurface(): void {
  clearRegisteredAgentTaskCache();
  toolRegistry.reinitialize();
  invalidateSkillCache();
}

type ToolSchema = ReturnType<typeof toolRegistry.getToolSchemas>[number];

function readToolSchemas(): readonly ToolSchema[] {
  const input: ToolSchemaBuildRequest = {
    invocation: { query: 'plugin uninstall surface test', promptKey: 'default' },
  };
  return toolRegistry.getToolSchemas(input);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSubagentTypes(schemas: readonly ToolSchema[]): readonly unknown[] {
  const parameters = schemas.find(schema => schema.function.name === 'subagent')?.function.parameters;
  if (!isRecord(parameters) || !isRecord(parameters.properties)) return [];
  const property = parameters.properties.subagent_type;
  return isRecord(property) && Array.isArray(property.enum) ? property.enum : [];
}

function readModelSurface() {
  const schemas = readToolSchemas();
  return {
    tool: schemas.some(schema => schema.function.name === TOOL_NAME),
    subagentType: readSubagentTypes(schemas).includes(SUBAGENT_TYPE),
    agent: builtin.getRegisteredAgentDefinitions().some(definition => definition.promptKey === PROMPT_KEY),
    skill: buildSkillCatalogXml().includes(SKILL_NAME),
  };
}

function writeSkill(skillRoot: string): void {
  const skillDir = path.join(skillRoot, SKILL_NAME);
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'SKILL.md'),
    ['---', `name: ${SKILL_NAME}`, `description: ${SKILL_NAME} skill`, '---', '', `# ${SKILL_NAME}`, ''].join('\n'),
    'utf8',
  );
}

function installAndEnable(current: Fixture): void {
  current.state.setInstalled(PLUGIN_ID, true, [PLATFORM_PLUGIN_META, FIXTURE_META]);
  current.state.setUserRemoved(PLUGIN_ID, false);
  current.state.setEnabled(PLUGIN_ID, true, [PLATFORM_PLUGIN_META, FIXTURE_META]);
}

beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-plugin-uninstall-surface-'));
  const db = new Database(path.join(root, 'workspace.sqlite'));
  for (const ddl of [...CORE_SCHEMAS, ...PLUGIN_PLATFORM_STATE_SCHEMAS]) db.exec(ddl);
  const state = new PluginStateService(db);
  state.ensureBuiltinInstalled([PLATFORM_PLUGIN_META]);
  state.ensureKnownPluginRegistered(FIXTURE_META);
  const skillRoot = path.join(root, 'skills');
  writeSkill(skillRoot);
  fixture = {
    db,
    root,
    userPluginRoot: path.join(root, 'plugins'),
    skillRoot,
    effectEvents: [],
    state,
  };
  runtime.clearPluginRuntimeStateForTests();
  runtime.setPluginRuntimeDatabase(db);
  ensurePluginSkillAvailabilityRegistered();
  // 本夹具不贡献 hiddenWorker；同步运行资源时仍会核对 worker 端口，这里给一个空实现。
  const unexpected = () => { throw new Error('fixture has no hidden workers'); };
  installBackendHiddenWorkerRuntimePort({
    registerHiddenWorker: unexpected,
    unregisterHiddenWorker: async () => false,
    hasHiddenWorker: () => false,
    listHiddenWorkerIds: () => [],
    ensureHiddenWorkerReady: unexpected,
    touchHiddenWorker: unexpected,
    invokeHiddenWorker: unexpected,
  });
});

afterEach(async () => {
  await clearSyncedBackendPluginRuntimeEffectsForTests();
  await clearSyncedBackendPluginHiddenWorkersForTests();
  clearBackendHiddenWorkerRuntimePortForTesting();
  clearPluginSkillSourceRootsForTests();
  builtin.resetBackendPluginRegistrationForRuntimeChange();
  // 先用只含平台的状态重建工具表，再撤掉数据库，避免后续测试读到本夹具的插件。
  runtime.setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  refreshModelSurface();
  runtime.clearPluginRuntimeDatabaseForTests();
  runtime.clearPluginRuntimeStateForTests();
  if (fixture) {
    fixture.db.close();
    fs.rmSync(fixture.root, { recursive: true, force: true });
    fixture = null;
  }
});

describe('卸载插件后的收缩（插件开发标准 T5）', () => {
  it('卸载后工具、Agent、子代理类型和随包 skill 退出模型可见面，专属运行效果停下且重启也不再拉起；重装后全部恢复', async () => {
    const current = requireFixture();
    installAndEnable(current);
    await startHost(current);
    expect(readModelSurface()).toEqual({ tool: true, subagentType: true, agent: true, skill: true });
    expect(() => getAgentTask(PROMPT_KEY)).not.toThrow();
    expect(current.effectEvents).toEqual(['started']);

    // 正式卸载顺序：先按“去掉它之后的启用集合”收口运行资源，再提交卸载事实。
    await builtin.drainBackendPluginRuntimeForRemoval(PLUGIN_ID);
    const removed = uninstallPluginLifecycle({
      db: current.db,
      userPluginRoot: current.userPluginRoot,
      pluginId: PLUGIN_ID,
      knownPlugins: [PLATFORM_PLUGIN_META, FIXTURE_META],
    });
    expect(removed.status).toBe('uninstalled');
    expect(current.effectEvents).toEqual(['started', 'stopped']);
    expect(runtime.getPluginRuntimeState(PLUGIN_ID)).toBe('missing');
    expect(runtime.getRuntimeEnabledPluginIds().has(PLUGIN_ID)).toBe(false);

    refreshModelSurface();
    expect(readModelSurface()).toEqual({ tool: false, subagentType: false, agent: false, skill: false });
    expect(() => getAgentTask(PROMPT_KEY)).toThrow('未找到 promptKey');

    // 重启后按数据库事实装配：已卸载的插件不能再拉起专属运行效果，也不能回到模型可见面。
    await startHost(current);
    expect(current.effectEvents).toEqual(['started', 'stopped']);
    expect(readModelSurface()).toEqual({ tool: false, subagentType: false, agent: false, skill: false });

    // 卸载留下的 enabled 残行也不能让它复活：运行时启用集合要求 installed=1。
    current.db.prepare('INSERT OR IGNORE INTO enabled_plugins (plugin_id) VALUES (?)').run(PLUGIN_ID);
    expect(runtime.getRuntimeEnabledPluginIds().has(PLUGIN_ID)).toBe(false);
    current.db.prepare('DELETE FROM enabled_plugins WHERE plugin_id = ?').run(PLUGIN_ID);

    // 随包重装并启用后全部恢复。
    installAndEnable(current);
    await startHost(current);
    expect(current.effectEvents).toEqual(['started', 'stopped', 'started']);
    expect(readModelSurface()).toEqual({ tool: true, subagentType: true, agent: true, skill: true });
    expect(() => getAgentTask(PROMPT_KEY)).not.toThrow();
  });

  it('停用与卸载对模型可见面一致：停用后同样全部收起，重新启用恢复', async () => {
    const current = requireFixture();
    installAndEnable(current);
    await startHost(current);
    expect(readModelSurface()).toEqual({ tool: true, subagentType: true, agent: true, skill: true });

    current.state.setEnabled(PLUGIN_ID, false, [PLATFORM_PLUGIN_META, FIXTURE_META]);
    await builtin.syncRegisteredBackendPluginRuntimeResources();
    refreshModelSurface();
    expect(readModelSurface()).toEqual({ tool: false, subagentType: false, agent: false, skill: false });
    expect(current.effectEvents).toEqual(['started', 'stopped']);

    current.state.setEnabled(PLUGIN_ID, true, [PLATFORM_PLUGIN_META, FIXTURE_META]);
    await builtin.syncRegisteredBackendPluginRuntimeResources();
    refreshModelSurface();
    expect(readModelSurface()).toEqual({ tool: true, subagentType: true, agent: true, skill: true });
    expect(current.effectEvents).toEqual(['started', 'stopped', 'started']);
  });
});
