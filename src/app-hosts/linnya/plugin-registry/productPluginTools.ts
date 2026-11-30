import { compareDottedVersions } from '@app/schemas';
import { PluginCoreAgentToolSchema, type PluginCoreAgentTool } from '@app/schemas/plugins/manifest';
// 中文说明：Knowledge 是 Core Agent 接纳插件工具的唯一历史例外（docs/product-model-overview.md）。
// 这是 Host 对具体插件清单的依赖，记在 .baseline/host-plugin-id-references.txt；其他插件不照此接入。
// 直接从这里引用，不经插件目录里的中转文件：中转会让插件 ID 门禁看不到这条依赖。
import knowledgeManifest from '../../../../packages/plugins/knowledge/plugin.json';

/** 产品发行批准的公开声明。此入口只决定当前可授予的能力。 */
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
