import { afterEach, describe, expect, it } from 'vitest';
import { ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { ONE_SHOT_PURPOSES, PromptKeys } from '@app/schemas';
import { platformBackendPlugin } from 'src/app-hosts/linnya/plugin-registry/builtin/platform.backend';
import { backendPlugin as baseBackendPlugin } from '@plugin/base/backend';
import { slidesBackendPlugin } from '@plugin/slides/backend';
import knowledgeBackendPlugin from '../knowledge/src/backend';
import { backendPlugin as decisionBackendPlugin } from '../decision/src/backend';
import { backendPlugin as canvasBackendPlugin } from '../canvas/src/backend';

import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { createRunToolRecoveryPort } from 'src/app-hosts/linnya/application/run-resumption/functions/createRunToolRecoveryPort';
import { decideUnsettledToolRetry } from 'src/app-hosts/linnya/application/run-resumption/functions/decideUnsettledToolRetry';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { admitProductPluginTools } from 'src/app-hosts/linnya/plugin-registry/productPluginTools';
import knowledgeCitationHistory from '../knowledge/citation-history.json';
import { knowledgeManifest } from '../knowledge/src/shared';

const approved = admitProductPluginTools(knowledgeManifest.id, knowledgeManifest.version, knowledgeManifest.coreAgentTools);
const trusted = { allowPluginCli: true, allowMultipartUpload: true, trustedProductTools: approved };
const search = 'knowledge_search';
const shallow = 'search_in_knowledgebase';
const list = 'list_knowledge_base';
const read = 'knowledge_read';
const roles = [
  { ids: ['default', 'research_v1', 'scheduled_default', 'scheduled_research', 'research_author_v1',
    'research_investigation_review_v1', 'research_argument_review_v1', 'research_source_review_v1'], tools: [search, read] },
  { ids: ['table_ai_fill'], tools: [search, list, read] },
  { ids: ['project_planning'], tools: [shallow, list, read] },
  { ids: ['subagent_general', 'subagent_document_editor'], tools: [shallow, read] },
];
const pluginTools = new Set([knowledgeBackendPlugin, slidesBackendPlugin, decisionBackendPlugin, canvasBackendPlugin, baseBackendPlugin]
  .flatMap(plugin => (plugin.toolClasses ?? []).map(Tool => new Tool().name)));
const hostOnly = new Set(['platform']);
const enabled = new Set(['platform', 'knowledge']);
afterEach(() => {
  backendPluginRegistry.clear();
  clearPluginRuntimeStateForTests();
});

describe('Core Agent 与插件工具的边界', () => {
  it('首次启动、启用、停用与重装时只把实际可用的工具装入各角色', () => {
    backendPluginRegistry.register(platformBackendPlugin);
    const base = backendPluginRegistry.getAgentDefinitions(hostOnly);
    for (const agent of base) expect(agent.config?.availableTools?.filter(name => pluginTools.has(name)) ?? []).toEqual([]);
    function install() {
      backendPluginRegistry.register(knowledgeBackendPlugin, trusted);
    }
    install();
    function checkEnabled() {
      const definitions = backendPluginRegistry.getAgentDefinitions(enabled);
      for (const id of roles.flatMap(role => role.ids)) expect(definitions.some(agent => agent.id === id), id).toBe(true);
      expect(definitions.find(agent => agent.id === PromptKeys.ANNOTATION)?.config?.availableTools).toEqual([]);
      for (const purpose of ONE_SHOT_PURPOSES) {
        expect(definitions.some(agent => agent.promptKey === purpose), purpose).toBe(false);
      }
      for (const agent of definitions) {
        const expected = roles.find(role => role.ids.includes(agent.id));
        if (agent.id === 'deep_search') continue; // 插件自己提供的 Agent 按自己的清单运行。
        expect(agent.config?.availableTools?.filter(name => pluginTools.has(name)) ?? [], agent.id).toEqual(expected?.tools ?? []);
      }
    }
    checkEnabled();
    expect(backendPluginRegistry.getAgentDefinitions(hostOnly)).toEqual(base);
    backendPluginRegistry.clear();
    backendPluginRegistry.register(platformBackendPlugin);
    install();
    checkEnabled();
  });

  it('发行授权只允许收窄；旧版工具仍能装配，未知写操作不能自报恢复', () => {
    for (const declaration of approved) {
      // 当前发行的引用工具必须已记进历史名称，工具日后退出授权时旧会话才能按原格式解码。
      if (declaration.citationFormat) expect(knowledgeCitationHistory[declaration.citationFormat]).toContain(declaration.name);
    }
    expect(admitProductPluginTools('third-party', '0.1.3', knowledgeManifest.coreAgentTools)).toEqual([]);
    expect(admitProductPluginTools('knowledge', '0.1.3')).toHaveLength(4);
    expect(admitProductPluginTools('knowledge', '0.1.4')).toEqual([]);
    expect(admitProductPluginTools('knowledge', '0.1.4', [
      { name: 'external_write', agents: ['default'], recovery: 'retry-read' },
      { name: shallow, agents: ['default', 'project_planning'], recovery: 'retry-read' },
    ])).toEqual([{ name: shallow, agents: ['project_planning'], citationFormat: undefined, recovery: undefined }]);
  });

  it('重试授权独立取自当前受信来源和启用的工具声明', () => {
    backendPluginRegistry.register(platformBackendPlugin);
    backendPluginRegistry.register(knowledgeBackendPlugin, { allowPluginCli: true, allowMultipartUpload: true });
    expect(backendPluginRegistry.getProductTools(enabled)).toEqual([]);
    backendPluginRegistry.clear();
    backendPluginRegistry.register(platformBackendPlugin);
    backendPluginRegistry.register(knowledgeBackendPlugin, trusted);
    function decide(ids: Set<string>, name: string) {
      setPluginRuntimeStateForTests({ enabledPluginIds: ids });
      return decideUnsettledToolRetry(name);
    }
    for (const name of [search, read]) {
      expect(decide(enabled, name)).toMatchObject({ kind: 'retry' });
      expect(decide(hostOnly, name)).toMatchObject({ kind: 'blocked' });
    }
    for (const name of [shallow, list, 'unknown_mutation', 'browse_document_by_chunk'])
      expect(decide(enabled, name)).toMatchObject({ kind: 'blocked' });
  });

  it('恢复器优先结算原凭据，仅将未知结果交给当前授权', async () => {
    const call = { id: ToolCallIdSchema.parse('original'), type: 'function' as const, function: { name: search, arguments: '{}' } };
    const noDecision = (): never => { throw new Error('已知结果不应申请重试'); };
    const receipt = { read: () => ({ result: 'saved', atomic_owner: 0 }) };
    expect(await createRunToolRecoveryPort(receipt, noDecision).reconcile(call, {})).toMatchObject({ kind: 'settled', result: { result: 'saved' } });
    const rolledBack = { read: () => ({ result: null, atomic_owner: 1 }) };
    expect(await createRunToolRecoveryPort(rolledBack, noDecision).reconcile(call, {})).toEqual({ kind: 'retry' });
    for (const decision of [{ kind: 'retry' }, { kind: 'blocked', reason: 'withdrawn' }] as const) {
      const recovery = createRunToolRecoveryPort(undefined, name => {
        expect(name).toBe(search);
        return decision;
      });
      expect(await recovery.reconcile(call, {})).toEqual(decision);
    }
  });
});
