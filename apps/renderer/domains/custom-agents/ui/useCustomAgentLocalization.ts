import { useLocalization } from '@app/localization';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { ensureCustomAgentsLocalizationRegistered } from '../orchestration/ensureCustomAgentsLocalizationRegistered';

export function useCustomAgentLocalization() {
  ensureCustomAgentsLocalizationRegistered();
  const { currentLocale, message } = useLocalization();
  const customAgentMessage: CustomAgentMessageResolver = (key, params) =>
    message(key, CUSTOM_AGENT_MESSAGE_FALLBACKS[key], params);
  return { currentLocale, customAgentMessage };
}
