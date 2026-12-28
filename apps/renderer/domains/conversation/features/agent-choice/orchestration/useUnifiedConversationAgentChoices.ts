import { computed, type ComputedRef } from 'vue';
import { useLocalization } from '@/app/localization';
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { findUserAgentDirectoryPort } from '../../user-agents';
import type { ConversationAgentChoiceDescriptor } from '../definitions/conversationAgentChoice';
import { buildConversationAgentChoices } from '../functions/buildConversationAgentChoices';

/** 响应式合并插件登记的会话 Agent 与用户自定义 Agent。 */
export function useUnifiedConversationAgentChoices(): ComputedRef<readonly ConversationAgentChoiceDescriptor[]> {
  const pluginChoices = useConversationAgentChoices();
  const userAgentDirectory = findUserAgentDirectoryPort();
  const { t } = useLocalization();

  return computed(() => buildConversationAgentChoices({
    pluginChoices: pluginChoices.value,
    userAgents: userAgentDirectory.agents.value,
    translate: t,
  }));
}
