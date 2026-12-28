import { useLocalization } from '@app/localization';
import {
  INBOX_REGISTRATION_MESSAGE_FALLBACKS,
  type InboxRegistrationMessageResolver,
} from '../definitions/inboxRegistrationMessageCatalog';
import { ensureInboxRegistrationLocalizationRegistered } from '../orchestration/ensureInboxRegistrationLocalizationRegistered';

export function useInboxRegistrationLocalization() {
  ensureInboxRegistrationLocalizationRegistered();
  const { currentLocale, message } = useLocalization();
  const registrationMessage: InboxRegistrationMessageResolver = (key, params) =>
    message(key, INBOX_REGISTRATION_MESSAGE_FALLBACKS[key], params);
  return { currentLocale, registrationMessage };
}
