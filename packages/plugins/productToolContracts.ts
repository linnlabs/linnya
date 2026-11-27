import { compareDottedVersions } from '@app/schemas';
import { PluginCoreAgentToolSchema, type PluginCoreAgentTool } from '@app/schemas/plugins/manifest';
import knowledgeManifest from './knowledge/plugin.json';

/** 产品发行批准的公开声明。只打包工具合同，历史回放无需加载插件代码或打开 Workspace。 */
const approvedTools = PluginCoreAgentToolSchema.array().parse(knowledgeManifest.coreAgentTools);

export function getProductPluginTools(pluginId: string): readonly PluginCoreAgentTool[] {
  return pluginId === knowledgeManifest.id ? approvedTools : [];
}

/** 发行清单限定权限上限，安装版本可以收窄。0.1.3 及更早的已发布 artifact 没有声明字段。 */
export function admitProductPluginTools(pluginId: string, version: string, requested?: readonly PluginCoreAgentTool[]): readonly PluginCoreAgentTool[] {
  const approved = getProductPluginTools(pluginId);
  const legacyVersion = compareDottedVersions(version, '0.1.3');
  if (!requested) return legacyVersion === -1 || legacyVersion === 0 ? approved : [];
  return approved.flatMap(limit => {
    const tool = requested.find(item => item.name === limit.name);
    if (!tool) return [];
    return [{ name: limit.name, agents: limit.agents.filter(id => tool.agents.includes(id)),
      citationFormat: tool.citationFormat === limit.citationFormat ? limit.citationFormat : undefined,
      recovery: tool.recovery === limit.recovery ? limit.recovery : undefined }];
  });
}

export function getProductToolCitationFormat(toolName: string) {
  return approvedTools.find(tool => tool.name === toolName)?.citationFormat;
}
