import { SkillManagementSettingsPage } from '@/domains/skills';
import { defineAsyncComponent } from 'vue';
import { registerSettingsContribution } from './settingsRegistry';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { getApplicationSurface } from '@/app/plugins/registry';
import {
  ChatModelsSettingsPage,
  FileRecognitionSettingsPage,
  ImageGenerationSettingsPage,
  KnowledgeRetrievalSettingsPage,
  MODEL_SETTINGS_PAGE_IDS,
} from '@/domains/model-configuration';
import { ensureSettingsLocalizationRegistered } from '../orchestration/ensureSettingsLocalizationRegistered';
import { SETTINGS_MESSAGE_FALLBACKS } from '../definitions/settingsMessageCatalog';

// 注册时只保留组件入口，用户进入对应 Tab 时再加载页面依赖。
const AboutTab = defineAsyncComponent(() => import('../ui/tabs/AboutTab.vue'));
const AppearanceTab = defineAsyncComponent(() => import('../ui/tabs/AppearanceTab.vue'));
const ConversationTab = defineAsyncComponent(() => import('../ui/tabs/ConversationTab.vue'));
const AiFeaturesTab = defineAsyncComponent(() => import('../ui/tabs/AiFeaturesTab.vue'));
const KitGalleryTab = defineAsyncComponent(() => import('../ui/tabs/KitGalleryTab.vue'));
const WebSearchTab = defineAsyncComponent(() => import('../ui/tabs/WebSearchTab.vue'));
const CommandPermissionSettingsTab = defineAsyncComponent(() => import('../features/command-permission-settings/ui/CommandPermissionSettingsTab.vue'));
const AgentSkillSetupTab = defineAsyncComponent(() => import('../features/agent-skill-setup/ui/AgentSkillSetupTab.vue'));
const StorageSpaceSettingsTab = defineAsyncComponent(() => import('../features/storage-space/ui/StorageSpaceSettingsTab.vue'));

let registered = false;

export function ensureCoreSettingsContributionsRegistered(): void {
  if (registered) return;

  ensureSettingsLocalizationRegistered();

  registerSettingsContribution({
    id: 'appearance',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.appearance'],
    titleMessageKey: 'settings.tabs.appearance',
    group: 'general',
    order: 10,
    component: AppearanceTab,
  });
  registerSettingsContribution({
    id: 'conversation',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.conversation'],
    titleMessageKey: 'settings.tabs.conversation',
    group: 'general',
    order: 20,
    component: ConversationTab,
  });
  registerSettingsContribution({
    id: 'command-permission',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.commandPermission'],
    titleMessageKey: 'settings.tabs.commandPermission',
    group: 'agents',
    order: 80,
    component: CommandPermissionSettingsTab,
  });
  registerSettingsContribution({
    id: 'external-agents',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.externalAgents'],
    titleMessageKey: 'settings.tabs.externalAgents',
    group: 'agents',
    order: 85,
    component: AgentSkillSetupTab,
  });
  registerSettingsContribution({
    id: 'storage-space',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.storageSpace'],
    titleMessageKey: 'settings.tabs.storageSpace',
    group: 'general',
    order: 20,
    component: StorageSpaceSettingsTab,
  });
  registerSettingsContribution({
    id: 'web-search',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.webSearch'],
    titleMessageKey: 'settings.tabs.webSearch',
    group: 'agents',
    order: 75,
    component: WebSearchTab,
  });
  registerSettingsContribution({
    id: MODEL_SETTINGS_PAGE_IDS.chatModels,
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.chatModels'],
    titleMessageKey: 'settings.tabs.chatModels',
    group: 'models',
    order: 30,
    component: ChatModelsSettingsPage,
    headerMode: 'page',
  });
  registerSettingsContribution({
    id: MODEL_SETTINGS_PAGE_IDS.imageGeneration,
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.imageGeneration'],
    titleMessageKey: 'settings.tabs.imageGeneration',
    group: 'models',
    order: 35,
    component: ImageGenerationSettingsPage,
    headerMode: 'page',
  });
  registerSettingsContribution({
    id: MODEL_SETTINGS_PAGE_IDS.knowledgeRetrieval,
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.knowledgeRetrieval'],
    titleMessageKey: 'settings.tabs.knowledgeRetrieval',
    group: 'models',
    order: 40,
    component: KnowledgeRetrievalSettingsPage,
    headerMode: 'page',
    // 这些模型只有知识库会用到。读的是插件的响应式状态，安装、停用后导航立即更新。
    isAvailable: () =>
      getApplicationSurface('knowledge-base', useEnabledPluginsStore().enabledPluginIds) !== null,
  });
  registerSettingsContribution({
    id: MODEL_SETTINGS_PAGE_IDS.fileRecognition,
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.fileRecognition'],
    titleMessageKey: 'settings.tabs.fileRecognition',
    group: 'models',
    order: 45,
    component: FileRecognitionSettingsPage,
    headerMode: 'page',
  });
  registerSettingsContribution({
    id: MODEL_SETTINGS_PAGE_IDS.aiFeatures,
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.aiFeatures'],
    titleMessageKey: 'settings.tabs.aiFeatures',
    group: 'models',
    order: 50,
    component: AiFeaturesTab,
    headerMode: 'page',
  });
  registerSettingsContribution({
    id: 'skills',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.skills'],
    titleMessageKey: 'settings.tabs.skills',
    group: 'agents',
    order: 70,
    component: SkillManagementSettingsPage,
    headerMode: 'page',
  });
  registerSettingsContribution({
    id: 'about',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.about'],
    titleMessageKey: 'settings.tabs.about',
    group: 'about',
    order: 90,
    component: AboutTab,
  });

  // Settings Kit 示例页：只在开发模式出现，供新建设置页时对照抄写。
  registerSettingsContribution({
    id: 'kit-gallery',
    title: SETTINGS_MESSAGE_FALLBACKS['settings.tabs.componentGallery'],
    titleMessageKey: 'settings.tabs.componentGallery',
    group: 'development',
    order: 910,
    component: KitGalleryTab,
    isAvailable: () => import.meta.env.DEV === true,
  });

  registered = true;
}
