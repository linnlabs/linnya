import { useLocalization } from '@app/localization';
import { INBOX_MESSAGE_FALLBACKS } from '../definitions/inboxMessageCatalog';
import type { InboxMessageResolver } from '../definitions/inboxMessages';
import { ensureInboxLocalizationRegistered } from '../orchestration/ensureInboxLocalizationRegistered';

export function useInboxLocalization() {
  ensureInboxLocalizationRegistered();
  const { currentLocale, message } = useLocalization();
  const inboxMessage: InboxMessageResolver = (key, params) =>
    message(key, INBOX_MESSAGE_FALLBACKS[key], params);
  return { currentLocale, inboxMessage };
}
