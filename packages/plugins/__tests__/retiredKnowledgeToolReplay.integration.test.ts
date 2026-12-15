import { expect, it, vi } from 'vitest';
import { admitProductPluginTools } from 'src/app-hosts/linnya/plugin-registry/productPluginTools';
import {
  admitCitationsFromConversationSubrunOutput,
  admitCitationsFromConversationToolOutput,
} from '@linnya/citation-domain/conversation-presentation';

// 只变更新发行的授权清单，旧会话里的工具名、来源和结果全部保持原样。
vi.mock('../knowledge/plugin.json', async importOriginal => {
  const { default: manifest } = await importOriginal<{ default: typeof import('../knowledge/plugin.json') }>();
  return { default: { ...manifest, coreAgentTools: manifest.coreAgentTools.filter(tool => tool.name !== 'knowledge_search') } };
});

it('撤回当前检索授权后，原主运行与子运行仍能从落盘结果还原相同引用', () => {
  const name = 'knowledge_search';
  const oldArtifactTools = admitProductPluginTools('knowledge', '0.1.3');
  expect(oldArtifactTools.some(tool => tool.name === name)).toBe(false);
  const citation = { ref: 'Ab3Def', index: 2, sourceType: 'knowledge_base', docId: 'doc-orchard', blockId: 'block-1', docTitle: 'orchard.md', snippet: 'Apple orchard.' };
  const result = {
    data: { query: 'apple', search_strategy: 'shallow', search_mode: 'global', doc_name: null, citations: { query: 'apple', searchMode: 'global', citations: [citation] } },
    observation: 'Apple orchard.',
  };
  expect(admitCitationsFromConversationToolOutput({ toolName: name, status: 'success', result })).toEqual({ citations: [citation] });
  expect(admitCitationsFromConversationSubrunOutput({ toolName: name, status: 'success', output: result })).toEqual({ citations: [citation] });
  expect(admitCitationsFromConversationToolOutput({ toolName: 'unknown_external_action', status: 'success', result })).toBeNull();
});
