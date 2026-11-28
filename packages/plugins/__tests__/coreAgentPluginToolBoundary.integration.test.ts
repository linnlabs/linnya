import { afterEach, describe, expect, it } from 'vitest';
import { ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { platformBackendPlugin } from 'src/app-hosts/linnya/plugin-registry/builtin/platform.backend';
import { slidesBackendPlugin } from '@plugin/slides/backend';
import knowledgeBackendPlugin from '../knowledge/src/backend';
import { backendPlugin as decisionBackendPlugin } from '../decision/src/backend';
import { backendPlugin as canvasBackendPlugin } from '../canvas/src/backend';

import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { createRunToolRecoveryPort } from 'src/app-hosts/linnya/application/run-resumption/functions/createRunToolRecoveryPort';
import { admitProductPluginTools } from '../productToolContracts';
import { getHistoricalToolCitationFormat } from '../productToolCitationHistory';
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
const pluginTools = new Set([knowledgeBackendPlugin, slidesBackendPlugin, decisionBackendPlugin, canvasBackendPlugin]
  .flatMap(plugin => (plugin.toolClasses ?? []).map(Tool => new Tool().name)));
const hostOnly = new Set(['platform']);
const enabled = new Set(['platform', 'knowledge']);
afterEach(() => backendPluginRegistry.clear());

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
      expect(definitions.find(agent => agent.id === 'writing')?.config?.availableTools).toEqual([]);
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
      if (declaration.citationFormat) expect(getHistoricalToolCitationFormat(declaration.name)).toBe(declaration.citationFormat);
    }
    expect(admitProductPluginTools('third-party', '0.1.3', knowledgeManifest.coreAgentTools)).toEqual([]);
    expect(admitProductPluginTools('knowledge', '0.1.3')).toHaveLength(4);
    expect(admitProductPluginTools('knowledge', '0.1.4')).toEqual([]);
    expect(admitProductPluginTools('knowledge', '0.1.4', [
      { name: 'external_write', agents: ['default'], recovery: 'retry-read' },
      { name: shallow, agents: ['default', 'project_planning'], recovery: 'retry-read' },
    ])).toEqual([{ name: shallow, agents: ['project_planning'], citationFormat: undefined, recovery: undefined }]);
  });

  it('普通来源无法贡献 Core 工具；恢复只接受启用的两个已知读取或已提交凭据', async () => {
    backendPluginRegistry.register(platformBackendPlugin);
    backendPluginRegistry.register(knowledgeBackendPlugin, { allowPluginCli: true, allowMultipartUpload: true });
    expect(backendPluginRegistry.getProductTools(enabled)).toEqual([]);
    backendPluginRegistry.clear();
    backendPluginRegistry.register(platformBackendPlugin);
    backendPluginRegistry.register(knowledgeBackendPlugin, trusted);
    const call = (name: string) => ({ id: ToolCallIdSchema.parse('interrupted'), type: 'function' as const, function: { name, arguments: '{}' } });
    const recover = (ids: Set<string>, name: string) => createRunToolRecoveryPort(undefined,
      toolName => backendPluginRegistry.getProductTools(ids).some(tool => tool.name === toolName && tool.recovery === 'retry-read')
    ).reconcile(call(name), {});
    const committed = createRunToolRecoveryPort({ read: () => ({ result: 'saved', atomic_owner: 0 }) }, () => false);
    expect(await committed.reconcile(call(read), {})).toMatchObject({ kind: 'settled', result: { result: 'saved' } });
    for (const name of [search, read]) {
      expect(await recover(enabled, name)).toMatchObject({ kind: 'retry' });
      expect(await recover(hostOnly, name)).toMatchObject({ kind: 'blocked' });
    }
    for (const name of [shallow, list, 'unknown_mutation', 'browse_document_by_chunk'])
      expect(await recover(enabled, name)).toMatchObject({ kind: 'blocked' });
  });
});
