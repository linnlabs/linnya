import type { PluginCoreAgentTool } from '@app/schemas/plugins/manifest';
import knowledgeHistory from './knowledge/citation-history.json';

/** 旧事件只有工具名。已发布的名称保留原结果格式；读取这份历史合同不会授予调用资格。 */
export function getHistoricalToolCitationFormat(toolName: string): PluginCoreAgentTool['citationFormat'] {
  if (knowledgeHistory['knowledge-search'].includes(toolName)) return 'knowledge-search';
  if (knowledgeHistory['knowledge-read'].includes(toolName)) return 'knowledge-read';
  return undefined;
}
