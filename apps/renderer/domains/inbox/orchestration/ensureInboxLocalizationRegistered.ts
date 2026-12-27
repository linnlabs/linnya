import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { INBOX_MESSAGE_CATALOG } from '../definitions/inboxMessageCatalog';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(INBOX_MESSAGE_CATALOG.owner);
  registered = false;
});

export function ensureInboxLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(INBOX_MESSAGE_CATALOG);
  registered = true;
}
