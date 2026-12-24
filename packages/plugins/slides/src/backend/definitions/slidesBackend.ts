import { isPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { SLIDES_PLUGIN_META, SLIDES_OWNED_TABLES } from '@plugin/slides/shared/pluginMeta';
import { SLIDES_PUSH_CHANNELS } from '@plugin/slides/shared/ipc';
import slidesAgent from '../agents/slides_agent';
import { slidesPluginMigrations } from '../persistence/slidesPluginMigrations';
import { resolveSlidesSkillResourceRoots } from '../skillResourceRoots';

export const SLIDES_RUNTIME_EFFECT_ID = 'slides-ppt-coordinator';
export const isSlidesDocumentEnabled = () => isPluginRuntimeEnabled(SLIDES_PLUGIN_META.id);
export const slidesAgentDefinitions = [slidesAgent] as const;

function wrapSlidesSelectedElementFence(content: string): string {
  const trimmedContent = content.trim();
  return trimmedContent
    ? `<selected_slides_element>\n${trimmedContent}\n</selected_slides_element>`
    : '<selected_slides_element />';
}

/** 目录发现、围栏注入和迁移先于业务调用，两个入口必须直接提供这些能力。 */
export const slidesBackendMetadata = {
  meta: SLIDES_PLUGIN_META,
  agentDefinitions: slidesAgentDefinitions,
  agentFences: [{
    kind: 'selected-slides-element',
    category: 'selection',
    llmRole: 'user',
    placement: 'before-current-user',
    lifetime: 'turn-only',
    // 中文说明：点选编辑的源码片段是 edit_file.old_string 的授权来源，
    // 不能被预算裁剪后让 agent 猜目标。
    mustKeep: true,
    maxBudgetFraction: 0.25,
    formatter: wrapSlidesSelectedElementFence,
  }],
  skillResourceRoots: resolveSlidesSkillResourceRoots(),
  rendererPush: { channels: SLIDES_PUSH_CHANNELS },
  ownedTables: SLIDES_OWNED_TABLES,
  pluginMigrations: slidesPluginMigrations,
} as const;
