import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { INBOX_REGISTRATION_MESSAGE_CATALOG } from '../definitions/inboxRegistrationMessageCatalog';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(INBOX_REGISTRATION_MESSAGE_CATALOG.owner);
  registered = false;
});

/** 延迟注册来件登记特性文案，与收件箱总览文案表各自独立，避免触碰既有 inbox 注册链。 */
export function ensureInboxRegistrationLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(INBOX_REGISTRATION_MESSAGE_CATALOG);
  registered = true;
}
