import { defineAsyncComponent } from 'vue';
import { registerSettingsContribution } from '@/domains/settings/public';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import { CUSTOM_AGENTS_SETTINGS_TAB_ID } from '../definitions/customAgentsSettings';
import { ensureCustomAgentsLocalizationRegistered } from '../orchestration/ensureCustomAgentsLocalizationRegistered';

// 只登记入口，用户翻到这一页时才加载页面代码。
const CustomAgentsSettingsPage = defineAsyncComponent(() => import('../ui/CustomAgentsSettingsPage.vue'));

let registered = false;

export function ensureCustomAgentsSettingsContributionRegistered(): void {
  if (registered) return;

  ensureCustomAgentsLocalizationRegistered();
  registerSettingsContribution({
    id: CUSTOM_AGENTS_SETTINGS_TAB_ID,
    title: CUSTOM_AGENT_MESSAGE_FALLBACKS['customAgents.title'],
    titleMessageKey: 'customAgents.title',
    group: 'agents',
    order: 65,
    component: CustomAgentsSettingsPage,
    headerMode: 'page',
  });

  registered = true;
}
