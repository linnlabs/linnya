import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { CUSTOM_AGENT_MESSAGE_CATALOG } from '../definitions/customAgentMessageCatalog';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(CUSTOM_AGENT_MESSAGE_CATALOG.owner);
  registered = false;
});

export function ensureCustomAgentsLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(CUSTOM_AGENT_MESSAGE_CATALOG);
  registered = true;
}
